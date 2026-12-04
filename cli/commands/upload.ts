// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * upload: 영수증 사진 여러 장을 한꺼번에 올린다. 웹의 "영수증 여러 장 올리기"와 같은 방식이다.
 *
 * 한 장마다: 사진을 줄이고 → 가림 상자를 덮은 사본을 만들고 → 그 사본만 지출 에이전트에 보내 →
 * 돌아온 내용을 "초안"으로 저장한다. 묻지 않고 끝까지 진행시키며, 확정은 사람이 한다 (confirm).
 *
 * 여러 장을 다룰 때 지키는 것
 * - 한 장이 끝날 때마다 기기에 저장한다. 중간에 끊겨도 앞의 것은 남는다.
 * - 올린 사진은 내용 지문으로 적어 둔다. 다시 실행하면 이미 올린 사진은 건너뛴다 (--force로 다시).
 * - 한 장이 실패해도 나머지는 계속한다. 서버가 잠시 쉬라고 하면(429) 그만큼 기다렸다 다시 한다.
 *   오래 쉬라고 하면(--max-wait보다 길면) 남은 사진은 건드리지 않고 멈춘다. 다시 실행하면 이어 간다.
 * - 원본은 이 기기에만 둔다. 실패한 사진의 원본은 다시 지운다.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { categoryChoices } from "@/lib/categories";
import type { Box } from "@/lib/mask";
import { findDuplicates, missingFields, newExpense } from "@/lib/status";
import type { Expense } from "@/lib/types";
import { AgentError, draftReceipt } from "../agent";
import { UsageError } from "../args";
import { autoSync, pickProject, type Command, type SyncSummary } from "../context";
import type { Device } from "../device";
import { isPdfFile, isPhotoFile, makeMaskedImage, sidecarBoxes } from "../image";
import { EXIT, won, type ExitCode } from "../output";
import type { FileKV } from "../store";
import { readBoxes, readPayment } from "./records";

/** 올린 사진의 색인: 사진 내용의 지문 → 그 사진으로 만든 기록 */
export const UPLOADS_KEY = "open-receipt:cli:uploads:v1";
export interface UploadMark { id: string; file: string; at: string }
export type UploadIndex = Record<string, UploadMark>;
export function loadUploads(kv: Pick<FileKV, "getItem">): UploadIndex {
  try {
    const d = JSON.parse(kv.getItem(UPLOADS_KEY) ?? "{}");
    return d && typeof d === "object" && !Array.isArray(d) ? d : {};
  } catch { return {}; }
}
export const saveUploads = (kv: Pick<FileKV, "setItem">, index: UploadIndex) => kv.setItem(UPLOADS_KEY, JSON.stringify(index));
export const fileHash = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");
/** 이미 올린 사진인지: 색인에 있고, 그 기록이 아직 이 기기에 있다. 기록을 지웠으면 다시 올릴 수 있다. */
export function alreadyUploaded(index: UploadIndex, hash: string, list: { id: string }[]): UploadMark | null {
  const mark = index[hash];
  return mark && list.some((e) => e.id === mark.id) ? mark : null;
}

/** 한 번에 맡기는 장 수의 상한. 서버는 기기마다 10분에 80번까지 받는다 (lib/rate-limit.ts의 AGENT_LIMIT). */
export const MAX_CONCURRENCY = 4;
/** 이만큼 올릴 때마다 단체 공간과 맞춘다 (웹은 한 번에 30장까지 받는다). */
export const BATCH = 30;
const MAX_FILE_BYTES = 40 * 1024 * 1024;

/** 파일과 폴더를 올릴 파일 목록으로 편다. 폴더는 바로 아래 파일만 (--recursive면 아래 폴더까지). 숨김 파일과 가림 설명 파일은 뺀다. */
export function expandPaths(inputs: string[], recursive = false): string[] {
  const out: string[] = [];
  const walk = (p: string, top: boolean) => {
    let st;
    try { st = statSync(p); } catch { throw new UsageError(`파일이나 폴더를 찾지 못했습니다: ${p}`); }
    if (st.isDirectory()) {
      if (!top && !recursive) return;
      for (const name of readdirSync(p).sort((a, b) => a.localeCompare(b, "ko", { numeric: true }))) {
        if (name.startsWith(".") || name.endsWith(".mask.json")) continue;
        walk(path.join(p, name), false);
      }
    } else if (st.isFile() && !(path.basename(p).endsWith(".mask.json"))) out.push(p);
  };
  for (const p of inputs) walk(p, true);
  return [...new Set(out)];
}

type Result = "uploaded" | "skipped" | "failed" | "unsupported" | "pending";
interface FileOutcome {
  file: string;
  result: Result;
  id?: string;
  date?: string;
  item?: string;
  amount?: number | null;
  status?: string;
  /** 확정에 필요한데 비어 있는 칸 */
  missing?: string[];
  /** 같은 영수증일 수 있는 기록의 id */
  duplicateOf?: string[];
  masks?: number;
  reason?: string;
  attempts?: number;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const upload: Command = {
  about: "영수증 사진 여러 장을 올려 에이전트가 초안으로 정리하게 한다",
  spec: { value: ["project", "memo", "payer", "payment", "concurrency", "max-wait"], multi: ["mask"], bool: ["dry-run", "force", "recursive"] },
  help: `open-receipt upload <파일|폴더>... [옵션]

  영수증 사진(JPG, PNG, WEBP, AVIF, GIF, TIFF)을 한 장씩 에이전트에 맡겨 "초안"으로 저장합니다. 묻지 않고 끝까지 진행하며,
  빠진 정보는 나중에 채우고 확정은 사람이 합니다 (open-receipt confirm --all-drafts).

  AI에는 가린 사본만 보냅니다. 원본은 이 기기와 단체 구성원에게만 있습니다.
  이름이나 카드번호가 보이는 영수증은 가릴 곳을 적어 주세요:
    --mask x,y,w,h         모든 사진에 같은 자리를 가립니다 (0~1 사이 비율, 왼쪽 위가 0,0). 여러 번 쓸 수 있습니다.
    <사진>.mask.json       그 사진에만 적용합니다. 예: receipt.jpg.mask.json 에 [{"x":0,"y":0.8,"w":1,"h":0.1}]

  --project <사업>         어느 사업의 기록인지 (없으면 설정의 첫 사업)
  --memo <메모>            모든 사진에 함께 전할 말. 전화번호·주민번호·카드번호는 가려서 보냅니다.
  --payer <결제자>  --payment org_card|transfer|personal|cash   모든 사진에 같은 값을 미리 넣습니다 (에이전트가 덮지 못합니다).
  --concurrency <n>        한 번에 맡기는 장 수 (기본 2, 최대 ${MAX_CONCURRENCY})
  --max-wait <초>          서버가 쉬라고 할 때 기다릴 수 있는 가장 긴 시간 (기본 90). 더 길면 남은 사진은 멈춥니다.
  --recursive              폴더 아래의 폴더까지
  --dry-run                올리지 않고 무엇을 올릴지만 봅니다
  --force                  이미 올린 사진도 다시 올립니다

  이미 올린 사진은 건너뛰므로, 끊기거나 일부가 실패하면 같은 명령을 다시 실행하면 됩니다.
  PDF와 아이폰의 HEIC 사진은 아직 올릴 수 없습니다. PDF는 웹 앱의 "영수증 여러 장 올리기"를 쓰고,
  HEIC는 JPG로 바꿔 주세요 (macOS: sips -s format jpeg a.heic --out a.jpg).

예시
  open-receipt upload ./영수증 --project "자원봉사자 워크숍" --memo "11월 워크숍 준비물과 다과"
  open-receipt upload a.jpg b.jpg --mask 0,0.82,1,0.1 --payment personal --payer "김총무"
  open-receipt upload ./영수증 --dry-run --json`,
  async run(ctx) {
    const { dev, out, args } = ctx;
    if (args._.length < 2) throw new UsageError("올릴 사진 파일이나 폴더를 적어 주세요.");
    const project = pickProject(ctx);
    const concurrency = Math.floor(Number(args.value.concurrency ?? 2));
    if (!Number.isFinite(concurrency) || concurrency < 1 || concurrency > MAX_CONCURRENCY) throw new UsageError(`--concurrency는 1부터 ${MAX_CONCURRENCY}까지입니다.`);
    const maxWait = Number(args.value["max-wait"] ?? 90);
    if (!Number.isFinite(maxWait) || maxWait < 0) throw new UsageError("--max-wait는 0 이상의 초입니다.");
    const common = readBoxes(args.multi.mask);
    const payment = args.value.payment ? readPayment(args.value.payment) : null;
    const payer = (args.value.payer ?? "").trim();
    const memo = args.value.memo ?? "";
    const dry = !!args.bool["dry-run"];
    const files = expandPaths(args._.slice(1), !!args.bool.recursive);
    if (!files.length) throw new UsageError("올릴 파일이 없습니다.");
    const lock = dev.lockOf(project);
    if (lock) { out.error(lock); out.result({ summary: true, ok: false, reason: "closed", project }); return EXIT.blocked; }

    const index = loadUploads(dev.store.kv);
    const outcomes: FileOutcome[] = [];
    const emit = (o: FileOutcome) => {
      outcomes.push(o);
      const name = path.basename(o.file);
      const text = o.result === "uploaded" ? `올림    ${name} → ${o.id} · ${o.date || "날짜 없음"} · ${o.item || "항목 미입력"} · ${won(o.amount)}${o.missing?.length ? ` · 확인 필요: ${o.missing.join(", ")}` : ""}${o.duplicateOf?.length ? ` · 중복 확인: ${o.duplicateOf.join(", ")}` : ""}`
        : o.result === "skipped" ? `건너뜀  ${name} · ${o.reason}`
          : o.result === "unsupported" ? `못 올림 ${name} · ${o.reason}`
            : o.result === "pending" ? `${dry ? "올릴 것" : "남김  "}  ${name}${o.reason ? ` · ${o.reason}` : ""}`
              : `실패    ${name} · ${o.reason}`;
      out.item(o, text);
    };

    // 1) 올릴 것을 고른다: 사진이 아닌 것, 이미 올린 것, 같은 사진이 두 번 든 것을 먼저 가려낸다.
    interface Job { file: string; hash: string; boxes: Box[] }
    const jobs: Job[] = [];
    const seen = new Map<string, string>();
    for (const file of files) {
      if (isPdfFile(file)) { emit({ file, result: "unsupported", reason: "PDF는 아직 CLI로 올릴 수 없습니다. 웹 앱의 \"영수증 여러 장 올리기\"를 쓰거나 사진으로 바꿔 주세요" }); continue; }
      if (!isPhotoFile(file)) { emit({ file, result: "unsupported", reason: "사진 파일(JPG, PNG 등)만 올릴 수 있습니다" }); continue; }
      let buf: Buffer;
      try {
        if (statSync(file).size > MAX_FILE_BYTES) { emit({ file, result: "failed", reason: "파일이 너무 큽니다 (40MB까지)" }); continue; }
        buf = readFileSync(file);
      } catch { emit({ file, result: "failed", reason: "파일을 읽지 못했습니다" }); continue; }
      const hash = fileHash(buf);
      const had = args.bool.force ? null : alreadyUploaded(index, hash, dev.list);
      if (had) { emit({ file, result: "skipped", id: had.id, reason: `이미 올린 사진입니다 (${had.id}). 다시 올리려면 --force` }); continue; }
      if (seen.has(hash)) { emit({ file, result: "skipped", reason: `${path.basename(seen.get(hash)!)}와 같은 사진입니다` }); continue; }
      seen.set(hash, file);
      let boxes: Box[];
      try { boxes = [...common, ...sidecarBoxes(file)]; } catch (e: any) { emit({ file, result: "failed", reason: String(e?.message ?? e) }); continue; }
      jobs.push({ file, hash, boxes }); // 사진은 맡길 때 다시 읽는다 (수백 장을 한꺼번에 들고 있지 않게)
    }
    const unmasked = jobs.filter((j) => !j.boxes.length).length;
    if (unmasked) out.warn(`가림 상자 없이 올리는 사진이 ${unmasked}장입니다. 이름이나 카드번호 전체가 보이는 영수증은 --mask나 <사진>.mask.json으로 가린 뒤 맡겨 주세요. AI와 후원자에게 이 사본이 보입니다.`);

    if (dry) {
      for (const j of jobs) emit({ file: j.file, result: "pending", masks: j.boxes.length, reason: j.boxes.length ? `가린 상자 ${j.boxes.length}개` : "가림 없음" });
      const s = tally(outcomes);
      out.result({ summary: true, dryRun: true, project, ...s }, `올릴 사진 ${s.pending}장 · 건너뜀 ${s.skipped}장 · 올릴 수 없는 파일 ${s.unsupported + s.failed}개 (${project})`);
      return s.unsupported + s.failed ? EXIT.partial : EXIT.ok;
    }

    // 2) 두 장씩(--concurrency) 나란히 맡긴다. 기기에 쓰는 일은 한 줄로 세운다.
    let chain: Promise<unknown> = Promise.resolve();
    const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
    /** 서버가 오래 쉬라고 해서 멈췄으면 그 이유 */
    let halted = "";
    let network = false;
    let sinceSync = 0;
    let lastSync: SyncSummary | null = null;
    let syncCode: ExitCode = EXIT.ok;
    const queue = [...jobs];
    out.note(`${jobs.length}장을 "${project}" 사업의 초안으로 정리합니다 (한 번에 ${concurrency}장).`);

    const one = async (job: Job) => {
      const id = newExpense().id;
      let attempts = 0;
      try {
        const buf = readFileSync(job.file);
        const image = await makeMaskedImage(buf, job.boxes);
        await dev.store.originals.put(id, await makeMaskedImage(buf, []));
        const base = newExpense({ id, project, submittedBy: dev.SUBMITTER, evidence: { kind: "receipt", image, original: true }, ...(payer ? { payer } : {}), ...(payment ? { paymentMethod: payment } : {}) });
        let next: Expense | null = null;
        for (;;) {
          if (halted) { await dev.store.originals.del(id); emit({ file: job.file, result: "pending", reason: halted, attempts }); return; }
          attempts++;
          try {
            const cur = dev.list;
            next = await draftReceipt(dev.server, base, image, {
              memo,
              history: cur.map((e) => ({ project: e.project, item: e.item, budgetCategory: e.budgetCategory, paymentMethod: e.paymentMethod ?? "", amount: e.amount, date: e.date })),
              categories: categoryChoices(dev.settings.categories, cur.map((e) => e.budgetCategory)),
              org: dev.settings.org, funder: dev.settings.funder,
            }, (st) => out.note(`  ${path.basename(job.file)}: ${st.label}`));
            break;
          } catch (e: any) {
            const err = e instanceof AgentError ? e : new AgentError(String(e?.message ?? e), null, false);
            if (err.network) network = true;
            if (err.retryAfter !== null) {
              // 서버가 쉬라고 했다. 기다릴 만하면 기다렸다 다시 하고, 너무 길면 남은 사진까지 멈춘다.
              if (err.retryAfter > maxWait) { halted = `서버가 ${err.retryAfter}초 뒤에 다시 하라고 합니다. 그 뒤에 같은 명령을 다시 실행하면 이어서 올립니다`; continue; }
              if (attempts < 5) { out.note(`  ${path.basename(job.file)}: 서버가 잠시 쉬라고 해서 ${err.retryAfter}초 기다립니다.`); await sleep(err.retryAfter * 1000); continue; }
            } else if (err.network && attempts < 3) { await sleep(attempts * 2000); continue; }
            throw err;
          }
        }
        // 초안으로 저장. 확정은 사람이 한다.
        const saved = await serial(async () => {
          const dups = findDuplicates(next!, dev.list);
          const res = await dev.persist([...dev.list, next!]);
          if (!res.blocked && res.saved) { index[job.hash] = { id, file: path.basename(job.file), at: new Date().toISOString() }; saveUploads(dev.store.kv, index); }
          return { res, dups };
        });
        if (saved.res.blocked) { await dev.store.originals.del(id); emit({ file: job.file, result: "failed", reason: dev.lockOf(next.project) || "마감된 사업이라 올리지 못했습니다", attempts }); return; }
        if (!saved.res.saved) { emit({ file: job.file, result: "failed", reason: "기기에 저장하지 못했습니다 (저장 공간을 확인해 주세요)", attempts }); return; }
        const now = dev.list.find((e) => e.id === id) ?? next;
        emit({ file: job.file, result: "uploaded", id, date: now.date, item: now.item, amount: now.amount, status: now.status, missing: missingFields(now), duplicateOf: saved.dups.map((d) => d.id), masks: job.boxes.length, attempts });
        // 여러 장이면 중간중간 단체 공간에 올려 둔다.
        if (++sinceSync >= BATCH) {
          sinceSync = 0;
          await serial(async () => { const s = await autoSync(ctx); lastSync = s.sync; if (s.code !== EXIT.ok) syncCode = s.code; });
        }
      } catch (e: any) {
        await dev.store.originals.del(id).catch(() => {});
        const heic = /\.hei[cf]$/i.test(job.file) && /이미지를 열지 못했습니다/.test(String(e?.message));
        emit({ file: job.file, result: "failed", reason: heic ? "HEIC 사진은 아직 읽지 못합니다. JPG로 바꿔 올려 주세요 (macOS: sips -s format jpeg 사진.heic --out 사진.jpg)" : String(e?.message ?? e), attempts });
      }
    };
    const worker = async () => { for (let job = queue.shift(); job; job = queue.shift()) await one(job); };
    await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
    await chain;

    // 3) 끝: 단체 공간에 올리고 요약한다.
    const s = tally(outcomes);
    if (s.uploaded) { const done = await autoSync(ctx); lastSync = done.sync ?? lastSync; if (done.code !== EXIT.ok) syncCode = done.code; }
    const total = outcomes.filter((o) => o.result === "uploaded").reduce((n, o) => n + (o.amount ?? 0), 0);
    const needFill = outcomes.filter((o) => o.result === "uploaded" && o.missing?.length).length;
    const dups = outcomes.filter((o) => o.result === "uploaded" && o.duplicateOf?.length).length;
    out.result({ summary: true, project, ...s, total, needFill, duplicates: dups, halted: halted || null, sync: lastSync },
      `올림 ${s.uploaded}장 (합계 ${won(total)}) · 건너뜀 ${s.skipped}장 · 실패 ${s.failed}장${s.unsupported ? ` · 올릴 수 없는 파일 ${s.unsupported}개` : ""}${s.pending ? ` · 남김 ${s.pending}장` : ""}`,
      halted ? `${halted}.` : "",
      needFill ? `${needFill}건은 필수 정보가 비어 있습니다. open-receipt list --status draft 로 보고 웹 앱에서 채워 주세요.` : "",
      dups ? `${dups}건은 같은 날짜와 금액의 기록이 이미 있습니다. 같은 영수증인지 확인해 주세요.` : "",
      s.failed ? "실패한 사진은 같은 명령을 다시 실행하면 그것만 다시 맡깁니다." : "",
      s.uploaded ? `다음: 초안을 확인한 뒤 open-receipt confirm --all-drafts --project "${project}"` : "");
    if (syncCode === EXIT.network || (network && s.failed) || halted) return EXIT.network;
    return s.failed || s.unsupported || s.pending || syncCode !== EXIT.ok ? EXIT.partial : EXIT.ok;
  },
};

function tally(list: FileOutcome[]) {
  const n = (r: Result) => list.filter((o) => o.result === r).length;
  return { uploaded: n("uploaded"), skipped: n("skipped"), failed: n("failed"), unsupported: n("unsupported"), pending: n("pending") };
}
