// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 결산과 마감: close check(마감 점검 에이전트), close, reopen, report, backup export.
 * 마감하면 그 사업의 기록을 더 올리거나 고치거나 지울 수 없다. 승인할 수 있는 사람이 하고, 다시 풀 수 있다.
 */
import { writeFileSync } from "node:fs";
import { changedAfterClose, closeBlock, closedBy, closeProject, closingOf, isClosed, reopenProject, unfinished } from "@/lib/closing";
import { BOM, toCsv } from "@/lib/csv";
import { recordsFingerprint, shortPrint, summarize } from "@/lib/ledger";
import { slotsOf } from "@/lib/photos";
import { buildReport, spendRate } from "@/lib/report";
import { BACKUP_KEY, makeBackup } from "@/lib/settings";
import { closeCheck } from "../agent";
import { UsageError } from "../args";
import { autoSync, pickProject, type Command, type Ctx } from "../context";
import { EXIT, won } from "../output";

async function check(ctx: Ctx) {
  const { dev, out } = ctx;
  const project = pickProject(ctx);
  const mine = dev.list.filter((e) => e.project === project);
  if (!mine.length) throw new UsageError(`"${project}" 사업에는 아직 기록이 없습니다.`);
  try {
    const r = await closeCheck(dev.server, project, mine, (st) => out.note(`  ${st.label}${st.detail ? ` — ${st.detail}` : ""}`));
    out.result({ project, briefing: r.briefing, requests: r.requests, unfinished: unfinished(dev.list, project) },
      `브리핑: ${r.briefing || "(없음)"}`,
      ...r.requests.flatMap((q, i) => [`요청 초안 ${i + 1} · ${q.item} ${won(q.amount)} · 받는 사람 ${q.to || "미정"}`, `  ${q.message}`]),
      r.requests.length ? "요청 문안은 초안입니다. 보내지 않았습니다. 사람이 확인해 직접 보내 주세요." : "");
    return EXIT.ok;
  } catch (e: any) {
    out.error(`${e?.message ?? e} 기록은 open-receipt list로 직접 확인할 수 있습니다.`);
    out.result({ project, ok: false, error: String(e?.message ?? e) });
    return EXIT.network;
  }
}

async function setClosing(ctx: Ctx, close: boolean) {
  const { dev, out, args } = ctx;
  const project = pickProject(ctx);
  const block = closeBlock(dev.ME, dev.POLICY);
  if (block) { out.error(`${block}.`); out.result({ ok: false, project, reason: block }); return EXIT.blocked; }
  const was = isClosed(dev.settings.closed, project);
  if (close === was) {
    out.result({ ok: true, project, closed: was, changed: false }, was ? `${project} 사업은 이미 마감되어 있습니다.` : `${project} 사업은 마감되어 있지 않습니다.`);
    return EXIT.ok;
  }
  const open = unfinished(dev.list, project);
  if (close && open && !args.bool.force) {
    out.error(`아직 끝나지 않은 기록이 ${open}건 있습니다 (초안, 증빙 보완, 승인 대기). 그대로 마감하면 이 상태로 잠깁니다. 그래도 마감하려면 --force를 붙여 주세요.`);
    out.result({ ok: false, project, reason: "unfinished", unfinished: open });
    return EXIT.blocked;
  }
  const st = dev.settings;
  dev.keep({ ...st, closed: close ? closeProject(st.closed, project, dev.APPROVER, dev.stampNow()) : reopenProject(st.closed, project, dev.APPROVER, dev.stampNow()) });
  const s = await autoSync(ctx);
  const print = shortPrint(await recordsFingerprint(dev.list.filter((e) => e.project === project)));
  out.result({ ok: true, project, closed: close, changed: true, unfinished: open, fingerprint: print, sync: s.sync },
    close ? `${project} 사업을 마감했습니다. 이제 이 사업의 기록은 올리거나 고칠 수 없습니다.` : `${project} 사업의 마감을 풀었습니다. 다시 기록을 올리고 고칠 수 있습니다.`,
    close && open ? `끝나지 않은 기록 ${open}건이 그 상태로 잠겼습니다.` : "",
    close ? `보고서 지문 ${print} (보고서를 보낼 때 함께 알려 두면 받은 분이 나중에 견줘 볼 수 있습니다)` : "");
  return s.code;
}

export const close: Command = {
  about: "사업을 마감한다. close check는 마감 전 점검을 에이전트에 맡긴다",
  spec: { value: ["project"], bool: ["force"] },
  help: `open-receipt close check [--project <사업>]
open-receipt close [--project <사업>] [--force]

  check   마감 점검 에이전트가 그 사업의 기록을 훑어 브리핑과 보완 요청 문안을 씁니다 (Liner, 크레딧 사용).
          기록을 바꾸지 않고, 요청을 보내지도 않습니다.
  close   사업을 마감합니다. 그 사업의 기록을 더 올리거나 고치거나 지울 수 없게 됩니다. 단체 공간에서는 승인자가 합니다.
          끝나지 않은 기록(초안, 증빙 보완, 승인 대기)이 있으면 --force가 필요합니다.

예시
  open-receipt close check --project "자원봉사자 워크숍"
  open-receipt close --project "자원봉사자 워크숍"`,
  run: (ctx) => (ctx.args._[1] === "check" ? check(ctx) : ctx.args._[1] ? Promise.reject(new UsageError("close 뒤에는 check만 올 수 있습니다. 사업은 --project로 적습니다.")) : setClosing(ctx, true)),
};

export const reopen: Command = {
  about: "사업의 마감을 푼다",
  spec: { value: ["project"] },
  help: `open-receipt reopen [--project <사업>]

  마감을 풀어 다시 기록을 올리고 고칠 수 있게 합니다. 누가 언제 풀었는지 남습니다.

예시
  open-receipt reopen --project "자원봉사자 워크숍"`,
  run: (ctx) => setClosing(ctx, false),
};

export const report: Command = {
  about: "사업의 결산보고서를 본다 (CSV로 내보낼 수 있다)",
  spec: { value: ["project", "csv"] },
  help: `open-receipt report [--project <사업>] [--csv <파일>]

  요약, 예산 항목별·결제 방식별 집행, 확인할 항목, 환급 대상, 변조 확인용 지문을 보여 줍니다.
  --csv는 지출 내역을 엑셀에서 열리는 CSV로 씁니다. --json이면 보고서 전체를 JSON으로 냅니다.

예시
  open-receipt report --project "자원봉사자 워크숍"
  open-receipt report --csv 워크숍_지출내역.csv --json`,
  async run(ctx) {
    const { dev, out, args } = ctx;
    const project = pickProject(ctx);
    const mine = dev.list.filter((e) => e.project === project);
    const r = buildReport(dev.list, project, undefined, dev.settings.budgets[project], closedBy(dev.settings.closed, project, dev.settings.org));
    const fingerprint = await recordsFingerprint(mine);
    const ledger = await summarize(dev.ledger);
    const after = changedAfterClose(dev.list, dev.settings.closed, project);
    if (args.value.csv) writeFileSync(args.value.csv, BOM + toCsv(mine));
    const closing = closingOf(dev.settings.closed, project);
    out.result({ org: dev.settings.org, report: r, proof: { fingerprint, print: shortPrint(fingerprint), ledger: { ...ledger, print: shortPrint(ledger.head) } }, closed: closing ? { at: closing.at } : null, changedAfterClose: after.map((e) => e.id), csv: args.value.csv ?? null },
      `${project} 결산보고서${closing ? ` (마감 ${closing.at.slice(0, 10)})` : " 초안"} · ${dev.settings.org}`,
      `지출 기간 ${r.period} · ${r.count}건 · 합계 ${won(r.total)} · 승인 완료 ${won(r.approvedTotal)}`,
      "예산 항목별",
      ...r.byCategory.map((c) => `  ${c.name}  ${c.count}건  ${won(c.amount)}${c.budget ? `  (예산 ${won(c.budget)}, ${spendRate(c.amount, c.budget)})` : ""}`),
      "결제 방식별",
      ...r.byPayment.map((c) => `  ${c.name}  ${c.count}건  ${won(c.amount)}`),
      "상태별",
      ...r.byStatus.map((c) => `  ${c.name}  ${c.count}건  ${won(c.amount)}`),
      r.openItems.length ? `확인할 항목 ${r.openItems.length}건` : "확인할 항목 없음",
      ...r.openItems.map((o) => `  ${o.item} ${won(o.amount)} · ${o.text}`),
      r.reimbursements.length ? `환급 대상 ${r.reimbursements.length}건 · ${won(r.reimbursementTotal)}` : "",
      ...r.reimbursements.map((x) => `  ${x.payer || "결제자 미입력"} · ${x.item} ${won(x.amount)}${x.approved ? " · 승인됨" : " · 승인 전"}`),
      after.length ? `마감 뒤에 바뀐 기록 ${after.length}건: ${after.slice(0, 5).map((e) => e.item || "항목 미입력").join(", ")}` : "",
      `보고서 지문 ${shortPrint(fingerprint)} · 원장 지문 ${shortPrint(ledger.head)} · 서명 ${ledger.entries}줄 · 기기 ${ledger.devices}대`,
      args.value.csv ? `CSV를 썼습니다: ${args.value.csv}` : "");
    return EXIT.ok;
  },
};

export const backup: Command = {
  about: "기록과 원본 사진을 백업 파일로 내보낸다",
  spec: {},
  help: `open-receipt backup export <파일>

  설정, 기록, 가린 사진, 원본 사진을 파일 하나에 담습니다. 웹 앱의 설정 → "백업 가져오기"로 열 수 있는 형식입니다.
  암호화하지 않은 파일이니 보관에 주의하세요. 단체 공간의 열쇠와 기기의 서명 열쇠는 들어 있지 않습니다.

예시
  open-receipt backup export 열린영수증_백업.json`,
  async run({ dev, out, args }) {
    if (args._[1] !== "export" || !args._[2]) throw new UsageError("쓰는 법: open-receipt backup export <파일>");
    const originals: Record<string, string> = {};
    for (const s of dev.list.flatMap(slotsOf)) {
      if (!s.original) continue;
      const img = await dev.store.originals.get(s.key);
      if (img) originals[s.key] = img;
    }
    const at = new Date().toISOString();
    writeFileSync(args._[2], makeBackup(dev.settings, dev.list, at, originals), { mode: 0o600 });
    dev.store.kv.setItem(BACKUP_KEY, at);
    out.result({ ok: true, file: args._[2], records: dev.list.length, originals: Object.keys(originals).length }, `백업 파일을 썼습니다: ${args._[2]} · 기록 ${dev.list.length}건, 원본 사진 ${Object.keys(originals).length}장`);
    return EXIT.ok;
  },
};
