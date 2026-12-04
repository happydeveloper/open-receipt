// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 기록 한 건씩 다루기: add, list, show, confirm, approve, return, delete.
 * 웹 앱의 직접 입력·대체 증빙, 목록과 찾기, 상세, 내용 확정, 승인·되돌리기, 삭제와 같은 규칙이다.
 * 확정과 승인은 사람이 명령을 내릴 때만 일어난다. 에이전트는 이 둘을 하지 못한다.
 */
import { readFileSync } from "node:fs";
import { fallbackSummary } from "@/lib/flow";
import { normalizeAmount } from "@/lib/draft";
import { slotsOf } from "@/lib/photos";
import { parsePrefill } from "@/lib/prefill";
import { filterExpenses } from "@/lib/search";
import { approvalBlock, approveExpense, attachReturnGuidance, confirmExpense, duplicateIds, findDuplicates, missingFields, newExpense, openItems, reconfirmExpense, returnExpense, withStatus } from "@/lib/status";
import { PAYMENT_LABEL, REIMB_LABEL, STATUS_LABEL, type Evidence, type Expense, type PaymentMethod, type Reimbursement, type Status } from "@/lib/types";
import { returnGrounds } from "../agent";
import { UsageError } from "../args";
import { autoSync, findRecord, need, pickProject, type Command } from "../context";
import { makeMaskedImage, parseBox, sidecarBoxes } from "../image";
import { brief, EXIT, line, won, type ExitCode } from "../output";

/** 날짜와 결제 방식은 지출 추가 링크가 알아듣는 말을 그대로 받는다 (lib/prefill.ts). */
export function readDate(v: string): string {
  const d = parsePrefill(`#add?date=${encodeURIComponent(v)}`)?.date;
  if (!d) throw new UsageError(`날짜를 읽지 못했습니다: ${v} (예: 2026-11-18)`);
  return d;
}
export function readPayment(v: string): PaymentMethod {
  const p = parsePrefill(`#add?pay=${encodeURIComponent(v)}`)?.paymentMethod;
  if (!p) throw new UsageError(`결제 방식을 읽지 못했습니다: ${v} (org_card 조직카드, transfer 계좌이체, personal 개인 선결제, cash 현금)`);
  return p;
}
export function readReimbursement(v: string): Reimbursement {
  const t = v.trim().toLowerCase().replace(/[\s-]/g, "_");
  if (["needed", "필요", "환급필요", "환급_필요", "yes"].includes(t)) return "needed";
  if (["not_needed", "불필요", "환급불필요", "환급_불필요", "no"].includes(t)) return "not_needed";
  if (["unknown", "미확인"].includes(t)) return "unknown";
  throw new UsageError(`환급 여부를 읽지 못했습니다: ${v} (needed 필요, not_needed 불필요)`);
}
export function readStatus(v: string): Status {
  const t = v.trim().toLowerCase().replace(/[\s-]/g, "_");
  const hit = (Object.keys(STATUS_LABEL) as Status[]).find((k) => k === t || STATUS_LABEL[k].replace(/\s/g, "_") === t);
  if (!hit) throw new UsageError(`상태를 읽지 못했습니다: ${v} (draft 초안, needs_evidence 증빙 보완, pending_approval 승인 대기, done 완료)`);
  return hit;
}
export function readBoxes(list: string[] | undefined) {
  return (list ?? []).map((t) => {
    const b = parseBox(t);
    if (!b) throw new UsageError(`가림 상자를 읽지 못했습니다: ${t} (x,y,w,h를 0~1 사이 비율로. 예: 0,0.8,1,0.1)`);
    return b;
  });
}
const ALT_KINDS = ["이체확인증", "거래명세서", "사유서", "기타"];

export const add: Command = {
  about: "지출 한 건을 직접 적는다 (에이전트 없이)",
  spec: {
    value: ["date", "amount", "item", "merchant", "purpose", "project", "budget", "payment", "payer", "reimbursement", "receipt", "alt-kind", "reason"],
    multi: ["mask"], bool: ["no-receipt", "refund", "confirm"],
  },
  help: `open-receipt add --date <날짜> --amount <금액> --item <항목> --payment <결제 방식> [옵션]

  에이전트 없이 지출 한 건을 적습니다 (웹의 "직접 입력"). 기본은 초안이고, --confirm을 붙이면 바로 확정합니다.

  --merchant <가맹점>  --purpose <목적>  --project <사업>  --budget <예산 항목>
  --payment org_card|transfer|personal|cash (조직카드, 계좌이체, 개인 선결제, 현금)
  --payer <결제자>  --reimbursement needed|not_needed
  --receipt <사진>     영수증 사진. --mask x,y,w,h(0~1 비율)로 가릴 곳을 적습니다. 여러 번 쓸 수 있습니다.
                       가린 사본이 후원자에게 보이고, 원본은 이 기기와 단체 구성원에게만 있습니다.
  --no-receipt         영수증이 없을 때. --alt-kind 이체확인증|거래명세서|사유서|기타, --reason <사유>
  --refund             환불(되돌려 받은 돈). 금액이 음수로 적힙니다.

예시
  open-receipt add --date 2026-11-18 --amount 26400 --item "행사 다과" --merchant "다온마트" --payment personal --payer "김총무" --reimbursement needed --receipt ./receipt.jpg --mask 0,0.8,1,0.1 --confirm
  open-receipt add --date 2026-11-19 --amount 12500 --item "강사 교통비" --payment transfer --no-receipt --alt-kind 이체확인증 --reason "이체확인증은 은행에 요청함"`,
  async run(ctx) {
    const { dev, out, args } = ctx;
    const project = pickProject(ctx);
    const lock = dev.lockOf(project);
    if (lock) { out.error(lock); out.result({ ok: false, reason: "closed", project }); return EXIT.blocked; }
    const refund = !!args.bool.refund;
    const raw = normalizeAmount(need(args, "amount"), true);
    if (raw === null) throw new UsageError(`금액을 읽지 못했습니다: ${args.value.amount}`);
    const amount = refund ? -Math.abs(raw) : raw;
    if (amount < 0 && !refund) throw new UsageError("음수 금액은 환불입니다. 환불이면 --refund를 붙여 주세요.");
    if (args.value.receipt && args.bool["no-receipt"]) throw new UsageError("--receipt와 --no-receipt는 함께 쓸 수 없습니다.");
    const id = newExpense().id;
    let evidence: Evidence = { kind: "none" };
    if (args.value.receipt) {
      const file = args.value.receipt;
      let buf: Buffer;
      try { buf = readFileSync(file); } catch { throw new UsageError(`사진 파일을 읽지 못했습니다: ${file}`); }
      const boxes = [...readBoxes(args.multi.mask), ...sidecarBoxes(file)];
      const image = await makeMaskedImage(buf, boxes);
      // 원본(가리지 않은 사진)은 이 기기의 보관함에만 둔다.
      await dev.store.originals.put(id, await makeMaskedImage(buf, []));
      evidence = { kind: "receipt", image, original: true };
      if (!boxes.length) out.warn("가림 상자 없이 올렸습니다. 이름이나 카드번호가 보이면 --mask로 가려 다시 올려 주세요. 가린 사본이 후원자에게 보입니다.");
    } else if (args.bool["no-receipt"]) {
      const altType = (args.value["alt-kind"] ?? "이체확인증").trim();
      if (!ALT_KINDS.includes(altType)) throw new UsageError(`--alt-kind는 ${ALT_KINDS.join(", ")} 가운데 하나입니다.`);
      evidence = { kind: "alternative", altType, reason: (args.value.reason ?? "").trim() };
    }
    let e = newExpense({
      id, date: readDate(need(args, "date")), amount, item: need(args, "item"), merchant: (args.value.merchant ?? "").trim(), purpose: (args.value.purpose ?? "").trim(),
      project, budgetCategory: (args.value.budget ?? "").trim(), paymentMethod: args.value.payment ? readPayment(args.value.payment) : null,
      payer: (args.value.payer ?? "").trim(), reimbursement: args.value.reimbursement ? readReimbursement(args.value.reimbursement) : "unknown",
      evidence, submittedBy: dev.SUBMITTER,
    });
    e = { ...e, summary: fallbackSummary(e) };
    const miss = missingFields(e);
    if (args.bool.confirm && !miss.length) e = reconfirmExpense(e, dev.SUBMITTER, undefined);
    const dups = findDuplicates(e, dev.list);
    const saved = await dev.persist([...dev.list, e]);
    if (saved.blocked) { out.error(lockedOf(saved.projects)); out.result({ ok: false, reason: "closed", project }); return EXIT.blocked; }
    const now = dev.list.find((x) => x.id === e.id)!;
    const s = await autoSync(ctx);
    if (dups.length) out.warn(`같은 날짜와 금액의 기록이 이미 ${dups.length}건 있습니다 (${dups.map((d) => d.id).join(", ")}). 같은 영수증인지 확인해 주세요.`);
    if (args.bool.confirm && miss.length) out.warn(`필수 정보가 비어 확정하지 않았습니다: ${miss.join(", ")}`);
    out.result({ ok: true, record: brief(now, dups.length > 0), duplicateOf: dups.map((d) => d.id), sync: s.sync },
      `${STATUS_LABEL[now.status]}(으)로 저장했습니다: ${now.id}`,
      `  ${now.date} · ${now.item} · ${won(now.amount)} · ${now.project}`,
      ...openItems(now).map((o) => `  확인할 항목: ${o.text}`));
    return s.code !== EXIT.ok ? s.code : args.bool.confirm && miss.length ? EXIT.partial : EXIT.ok;
  },
};
const lockedOf = (projects: string[]) => `${projects.join(", ")} 사업은 마감되어 기록을 올리거나 고칠 수 없습니다. 고치려면 마감을 풀어 주세요 (open-receipt reopen).`;

export const list: Command = {
  about: "기록 목록을 보고 찾는다",
  spec: { value: ["project", "status", "query"] },
  help: `open-receipt list [--project <사업>] [--status draft|needs_evidence|pending_approval|done] [--query <찾는 말>]

  기록을 날짜순으로 보여 줍니다. --project를 주지 않으면 모든 사업을 봅니다.
  --query는 항목, 가맹점, 목적, 결제자, 올린 사람, 금액에서 찾습니다. --json이면 한 줄에 한 건씩 냅니다.

예시
  open-receipt list --status pending_approval
  open-receipt list --project "자원봉사자 워크숍" --query 다과 --json`,
  async run({ dev, out, args }) {
    const project = (args.value.project ?? "").trim();
    const status = args.value.status ? readStatus(args.value.status) : "all";
    const pool = project ? dev.list.filter((e) => e.project === project) : dev.list;
    const shown = filterExpenses(pool, { q: args.value.query ?? "", status }).sort((a, b) => a.date.localeCompare(b.date) || a.item.localeCompare(b.item));
    const dup = duplicateIds(dev.list);
    for (const e of shown) out.item(brief(e, dup.has(e.id)), line(e, dup.has(e.id)));
    const total = shown.reduce((n, e) => n + (e.amount ?? 0), 0);
    if (out.json) out.result({ summary: true, count: shown.length, total, project: project || null });
    else out.note(shown.length ? `${shown.length}건 · 합계 ${won(total)}` : "맞는 기록이 없습니다.");
    return EXIT.ok;
  },
};

export const show: Command = {
  about: "기록 한 건을 자세히 본다 (확인할 항목, 서명 확인, 변경 이력)",
  spec: {},
  help: `open-receipt show <id>

  id는 앞이나 뒤 몇 글자만 적어도 하나로 정해지면 찾습니다.

예시
  open-receipt show e_mh2k1x9a_4f7q2c
  open-receipt show 4f7q2c --json`,
  async run({ dev, out, args }) {
    if (!args._[1]) throw new UsageError("어느 기록인지 id를 적어 주세요.");
    const e = findRecord(dev, args._[1]);
    const au = await dev.audit(e);
    const dups = findDuplicates(e, dev.list);
    out.result({ ...brief(e, dups.length > 0), guidance: e.guidance ?? null, returnedGuidance: e.returned?.guidance ?? null, log: e.log ?? [], audit: au, duplicateOf: dups.map((d) => d.id), closed: !!dev.lockOf(e.project) },
      `${e.id} · ${STATUS_LABEL[e.status]}${dev.lockOf(e.project) ? " · 마감된 사업" : ""}`,
      `지출      ${e.date || "날짜 없음"} · ${e.item || "항목 미입력"} · ${won(e.amount)}`,
      `가맹점    ${e.merchant || "미입력"}`,
      `목적      ${e.purpose || "미입력"}`,
      `사업·행사 ${e.project || "미입력"}${e.budgetCategory ? ` · ${e.budgetCategory}` : ""}`,
      `결제      ${e.paymentMethod ? PAYMENT_LABEL[e.paymentMethod] : "미입력"}${e.payer ? ` · ${e.payer}` : ""}${e.paymentMethod === "personal" ? ` · ${REIMB_LABEL[e.reimbursement]}` : ""}`,
      `증빙      ${e.evidence.kind === "receipt" ? (e.evidence.image ? "영수증 첨부 (가림 처리)" : "영수증 미첨부") : e.evidence.kind === "alternative" ? `대체 증빙(${e.evidence.altType || "사유서"})${e.evidence.reason ? ` · ${e.evidence.reason}` : ""}` : "없음"}${(e.evidence.extra ?? []).length ? ` · 함께 묶은 자료 ${(e.evidence.extra ?? []).map((a) => a.label).join(", ")}` : ""}`,
      `책임      올림 ${e.submittedBy || "이름 없음"}${e.approvedBy ? ` · 승인 ${e.approvedBy} (${(e.approvedAt ?? "").slice(0, 10)})` : " · 승인 전"}`,
      e.summary ? `요약      ${e.summary}` : "",
      ...openItems(e).map((o) => `확인할 항목: ${o.text}`),
      dups.length ? `같은 영수증일 수 있는 기록: ${dups.map((d) => d.id).join(", ")}` : "",
      `서명      ${au.signed ? `지금 내용에 서명 있음 (${au.signer?.name || "이름 없음"})` : "지금 내용에 서명한 줄이 없습니다"}${au.approval ? ` · ${au.approval.text}` : ""}`,
      ...(e.guidance?.checklist ?? []).map((c) => `확인할 자료: ${c.text} (${c.sourceUrl})`),
      ...(e.returned?.guidance?.checklist ?? []).map((c) => `사유와 관련된 공개 지침: ${c.text} (${c.sourceUrl})`),
      ...(e.log ?? []).map((l) => `이력      ${l.at.slice(0, 16).replace("T", " ")} ${l.by}: ${l.text}`));
    return EXIT.ok;
  },
};

/** 여러 건을 차례로 처리하고 한 건마다 결과를 낸다. */
interface Done { id: string; ok: boolean; status?: Status; reason?: string }

export const confirm: Command = {
  about: "초안을 확정해 승인 대기로 넘긴다",
  spec: { bool: ["all-drafts"], value: ["project"] },
  help: `open-receipt confirm <id>...
open-receipt confirm --all-drafts [--project <사업>]

  올린 사람의 확정입니다. 필수 정보(일자, 금액, 항목, 사업·행사, 결제 방식)가 비어 있으면 확정하지 않고 무엇이 비었는지 알립니다.
  --all-drafts는 필수 정보가 다 채워진 초안을 한꺼번에 확정합니다. 같은 영수증일 수 있는 초안은 남겨 두니 하나씩 확인해 주세요.

예시
  open-receipt confirm 4f7q2c 9x8w1z
  open-receipt confirm --all-drafts --project "자원봉사자 워크숍"`,
  async run(ctx) {
    const { dev, out, args } = ctx;
    const done: Done[] = [];
    let held = 0;
    let next = dev.list;
    if (args.bool["all-drafts"]) {
      const project = (args.value.project ?? "").trim();
      const ready = dev.list.filter((e) => (!project || e.project === project) && !dev.lockOf(e.project) && e.status === "draft" && !e.confirmed && missingFields(e).length === 0);
      // 같은 영수증일 수 있는 초안은 남겨 두고 사람이 하나씩 확인하게 한다. 초안끼리 겹치면 먼저 것만 확정한다.
      const kept: Expense[] = dev.list.filter((e) => e.confirmed);
      const ids = new Set<string>();
      for (const e of ready) {
        if (findDuplicates(e, kept).length) { held++; done.push({ id: e.id, ok: false, reason: "같은 영수증일 수 있어 초안으로 남겼습니다. 열어서 확인한 뒤 id로 확정해 주세요" }); continue; }
        ids.add(e.id); kept.push(e);
      }
      next = dev.list.map((e) => (ids.has(e.id) ? confirmExpense(e, dev.SUBMITTER) : e));
      for (const id of ids) done.push({ id, ok: true });
    } else {
      if (args._.length < 2) throw new UsageError("확정할 기록의 id를 적거나 --all-drafts를 쓰세요.");
      for (const t of args._.slice(1)) {
        const e = findRecord(dev, t);
        const lock = dev.lockOf(e.project);
        const miss = missingFields(e);
        if (lock) done.push({ id: e.id, ok: false, reason: lock });
        else if (miss.length) done.push({ id: e.id, ok: false, reason: `필수 정보가 비어 있습니다: ${miss.join(", ")}` });
        else if (e.confirmed) done.push({ id: e.id, ok: false, reason: `이미 확정한 기록입니다 (${STATUS_LABEL[e.status]})` });
        else { next = next.map((x) => (x.id === e.id ? reconfirmExpense(withStatus(x.summary ? x : { ...x, summary: fallbackSummary(x) }), dev.SUBMITTER, x, dev.stampNow()) : x)); done.push({ id: e.id, ok: true }); }
      }
    }
    return finish(ctx, next, done, "확정", held);
  },
};

export const approve: Command = {
  about: "승인 대기인 기록을 승인한다",
  spec: { bool: ["all-pending"], value: ["project"] },
  help: `open-receipt approve <id>...
open-receipt approve --all-pending [--project <사업>]

  단체 공간에서는 승인자 역할만 승인하고, 자기가 올린 지출은 승인하지 못합니다 (단체가 "등록자도 승인"으로 정했으면 됩니다).
  혼자 쓰는 기기는 등록과 승인을 함께 합니다. 누가 승인했는지는 이력과 서명 원장에 남습니다.

예시
  open-receipt approve 4f7q2c
  open-receipt approve --all-pending --project "자원봉사자 워크숍"`,
  async run(ctx) {
    const { dev, args } = ctx;
    const project = (args.value.project ?? "").trim();
    const targets = args.bool["all-pending"] ? dev.list.filter((e) => e.status === "pending_approval" && (!project || e.project === project)) : args._.slice(1).map((t) => findRecord(dev, t));
    if (!args.bool["all-pending"] && !targets.length) throw new UsageError("승인할 기록의 id를 적거나 --all-pending을 쓰세요.");
    const done: Done[] = [];
    let next = dev.list;
    for (const e of targets) {
      const block = dev.lockOf(e.project) || approvalBlock(e, dev.ME, dev.POLICY);
      if (block) { done.push({ id: e.id, ok: false, reason: block }); continue; }
      next = next.map((x) => (x.id === e.id ? approveExpense(x, dev.APPROVER, dev.stampNow()) : x));
      done.push({ id: e.id, ok: true });
    }
    return finish(ctx, next, done, "승인");
  },
};

async function finish(ctx: Parameters<Command["run"]>[0], next: Expense[], done: Done[], verb: string, held = 0): Promise<ExitCode> {
  const { dev, out } = ctx;
  const okIds = done.filter((d) => d.ok).map((d) => d.id);
  let blocked = 0;
  if (okIds.length) blocked = (await dev.persist(next)).blocked;
  const s = okIds.length ? await autoSync(ctx) : { sync: null, code: EXIT.ok };
  for (const d of done) {
    const e = dev.list.find((x) => x.id === d.id);
    if (e) d.status = e.status;
    out.item({ id: d.id, ok: d.ok, status: d.status ?? null, statusLabel: d.status ? STATUS_LABEL[d.status] : null, reason: d.reason ?? null },
      d.ok ? `${verb}했습니다: ${d.id}${e ? ` · ${e.item} ${won(e.amount)} · ${STATUS_LABEL[e.status]}` : ""}` : `${verb}하지 않았습니다: ${d.id} · ${d.reason}`);
  }
  const failed = done.length - okIds.length;
  if (out.json) out.result({ summary: true, done: okIds.length, failed, held, sync: s.sync });
  else out.note(`${okIds.length}건을 ${verb}했습니다.${failed ? ` ${failed}건은 하지 않았습니다.` : ""}${!done.length ? ` ${verb}할 기록이 없습니다.` : ""}`);
  if (blocked) return EXIT.blocked;
  return s.code !== EXIT.ok ? s.code : failed ? EXIT.partial : EXIT.ok;
}

export const ret: Command = {
  about: "승인 대기인 기록을 사유를 적어 올린 사람에게 되돌린다",
  spec: { value: ["reason"], bool: ["grounds"] },
  help: `open-receipt return <id> --reason <사유> [--grounds]

  승인할 수 있는 사람이 고쳐 달라고 되돌립니다. 기록은 지워지지 않고 초안으로 돌아가며, 사유가 올린 사람의 "확인할 항목"으로 보입니다.
  --grounds를 붙이면 사유와 관련된 공개 지침을 찾아 출처와 함께 붙입니다 (Liner 검색, 크레딧 사용). 찾지 못해도 되돌린 것은 남습니다.

예시
  open-receipt return 4f7q2c --reason "참석자 명단을 함께 붙여 주세요"
  open-receipt return 4f7q2c --reason "3만원이 넘어 카드전표가 필요합니다" --grounds`,
  async run(ctx) {
    const { dev, out, args } = ctx;
    if (!args._[1]) throw new UsageError("되돌릴 기록의 id를 적어 주세요.");
    const e = findRecord(dev, args._[1]);
    const reason = need(args, "reason");
    const block = dev.lockOf(e.project) || approvalBlock(e, dev.ME, dev.POLICY);
    if (block) { out.error(`${block}.`); out.result({ ok: false, id: e.id, reason: block }); return EXIT.blocked; }
    const back = returnExpense(e, dev.APPROVER, reason, dev.stampNow());
    await dev.persist(dev.list.map((x) => (x.id === e.id ? back : x)));
    let grounds: { found: number; error?: string } | null = null;
    if (args.bool.grounds) {
      // 되돌리기는 여기서 끝났다. 근거 찾기는 그 뒤의 일이라 실패해도 되돌린 것은 남는다.
      try {
        const guidance = await returnGrounds(dev.server, back, { org: dev.settings.org, funder: dev.settings.funder }, dev.stampNow(), (st) => out.note(`  ${st.label}${st.detail ? ` — ${st.detail}` : ""}`));
        await dev.persist(dev.list.map((x) => (x.id === e.id && x.returned?.at === back.returned!.at ? attachReturnGuidance(x, guidance) : x)));
        grounds = { found: guidance.checklist.length };
      } catch (er: any) {
        grounds = { found: 0, error: String(er?.message ?? er) };
        out.warn(`${grounds.error} 되돌린 것은 저장되었습니다. 근거는 다시 찾을 수 있습니다.`);
      }
    }
    const s = await autoSync(ctx);
    const now = dev.list.find((x) => x.id === e.id)!;
    out.result({ ok: true, record: brief(now), grounds, guidance: now.returned?.guidance ?? null, sync: s.sync },
      `${e.item} ${won(e.amount)}을 되돌렸습니다. ${e.submittedBy || "올린 사람"} 님에게 사유가 전해집니다.`,
      ...(now.returned?.guidance?.checklist ?? []).map((c) => `  사유와 관련된 공개 지침: ${c.text} (${c.sourceUrl})`),
      grounds && !grounds.error && !grounds.found ? "  사유와 관련된 공개 지침을 찾지 못했습니다. 사유는 그대로 전해집니다." : "");
    return s.code !== EXIT.ok ? s.code : grounds?.error ? EXIT.partial : EXIT.ok;
  },
};

export const del: Command = {
  about: "기록을 지운다 (다른 기기에서도 지워진다)",
  spec: { bool: ["yes"] },
  help: `open-receipt delete <id> --yes

  기록과 그 사진을 이 기기에서 지우고, 단체 공간이면 다른 기기에서 되살아나지 않게 삭제 기록을 남깁니다. 되돌릴 수 없어 --yes가 필요합니다.
  마감된 사업의 기록은 지울 수 없습니다.

예시
  open-receipt delete 4f7q2c --yes`,
  async run(ctx) {
    const { dev, out, args } = ctx;
    if (!args._[1]) throw new UsageError("지울 기록의 id를 적어 주세요.");
    const e = findRecord(dev, args._[1]);
    const lock = dev.lockOf(e.project);
    if (lock) { out.error(lock); out.result({ ok: false, id: e.id, reason: "closed" }); return EXIT.blocked; }
    if (!args.bool.yes) throw new UsageError(`지우면 되돌릴 수 없습니다. 지우려면 --yes를 붙여 주세요: ${e.id} · ${e.date} · ${e.item} · ${won(e.amount)}`);
    // 다른 기기에서 되살아나지 않도록 삭제 기록을 남긴다.
    dev.bury([e.id]);
    await dev.persist(dev.list.filter((x) => x.id !== e.id));
    for (const key of new Set([e.id, ...slotsOf(e).map((s) => s.key)])) { await dev.store.originals.del(key); await dev.store.masked.del(key); }
    const s = await autoSync(ctx);
    out.result({ ok: true, id: e.id, sync: s.sync }, `지웠습니다: ${e.id} · ${e.item} ${won(e.amount)}`);
    return s.code;
  },
};
