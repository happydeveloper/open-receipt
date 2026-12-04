// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 나누기: share invite·add-link·report, sponsor on·off·link.
 *
 *   초대 링크        함께 올리고 승인할 사람에게. 링크를 가진 사람은 기록을 읽고 고칠 수 있다
 *   지출 추가 링크   다른 결제자에게. 열면 지출 추가 화면이 받은 내용으로 채워진다. 저장하지는 않는다
 *   공유 링크        결산보고서를 주소에 담은 읽기 전용 링크. 서버에 저장하지 않는다
 *   후원자용 보기    결산보고서와 가린 사진을 후원자 열쇠로 암호화해 올린 읽기 전용 화면
 *
 * 모든 링크는 내용이나 열쇠를 주소의 # 뒤에 싣는다. # 뒤는 서버로 가지 않는다.
 */
import { closedBy } from "@/lib/closing";
import { normalizeAmount } from "@/lib/draft";
import { recordsFingerprint, shortPrint, summarize } from "@/lib/ledger";
import { parsePrefill, prefillHash, type Prefill } from "@/lib/prefill";
import { buildReport, buildVendorReport, vendorOf, vendorsOf } from "@/lib/report";
import { buildShare, encodeShare, LONG_LINK } from "@/lib/share";
import { isLocked } from "@/lib/sync-crypto";
import { UsageError, type Parsed } from "../args";
import { autoSync, pickProject, type Command, type Ctx } from "../context";
import { EXIT } from "../output";
import { readDate, readPayment } from "./records";

/** 옵션에서 지출 추가 링크의 내용을 만든다. 링크가 받지 못하는 값(환불, 0원)은 여기서 막는다. */
export function prefillOf(args: Parsed): Prefill {
  const p: Prefill = {};
  if (args.value.date) p.date = readDate(args.value.date);
  if (args.value.amount !== undefined) {
    const n = normalizeAmount(args.value.amount);
    if (n === null || /^\s*[-−]/.test(args.value.amount)) throw new UsageError(`금액을 읽지 못했습니다: ${args.value.amount} (지출 추가 링크는 환불을 받지 않습니다)`);
    p.amount = n;
  }
  const text = (name: string, field: "item" | "merchant" | "purpose" | "project" | "budgetCategory" | "payer" | "memo") => { const v = (args.value[name] ?? "").trim(); if (v) p[field] = v; };
  text("item", "item"); text("merchant", "merchant"); text("purpose", "purpose"); text("project", "project"); text("budget", "budgetCategory"); text("payer", "payer"); text("memo", "memo");
  if (args.value.payment) p.paymentMethod = readPayment(args.value.payment);
  return p;
}
/** 지출 추가 링크. 앱이 다시 읽었을 때 같은 내용이 나오는지 확인하고, 달라진 칸이 있으면 그 이름을 함께 돌려준다 (너무 긴 글은 잘린다). */
export function addLink(server: string, p: Prefill): { link: string; read: Prefill; changed: string[] } {
  const hash = prefillHash(p);
  const read = parsePrefill(hash) ?? {};
  const changed = (Object.keys(p) as (keyof Prefill)[]).filter((k) => read[k] !== p[k]);
  return { link: `${server}/app${hash}`, read, changed };
}

async function reportLink(ctx: Ctx) {
  const { dev, out, args } = ctx;
  const vendor = (args.value.vendor ?? "").trim();
  const project = vendor ? "" : pickProject(ctx);
  if (vendor && !vendorsOf(dev.list).some((v) => v.name === vendor)) throw new UsageError(`그 거래처의 기록이 없습니다: ${vendor}. 가맹점 이름을 기록에 적힌 그대로 적어 주세요.`);
  const subset = dev.list.filter((e) => (vendor ? vendorOf(e) === vendor : e.project === project));
  const r = vendor ? buildVendorReport(dev.list, vendor) : buildReport(dev.list, project, undefined, dev.settings.budgets[project], closedBy(dev.settings.closed, project, dev.settings.org));
  const proof = { fingerprint: await recordsFingerprint(subset), ledger: await summarize(dev.ledger) };
  const options = { includeRows: !args.bool["summary-only"], showNames: !!args.bool.names };
  const link = `${dev.server}/r#${await encodeShare({ ...buildShare(r, dev.settings.org, options), proof })}`;
  const long = link.length > LONG_LINK;
  if (long) out.warn("링크가 길어 일부 메신저에서 잘릴 수 있습니다. --summary-only로 줄이거나 보고서 파일을 보내 주세요.");
  out.result({ link, scope: vendor ? "vendor" : "project", name: vendor || project, count: r.count, total: r.total, options, fingerprint: proof.fingerprint, print: shortPrint(proof.fingerprint), long },
    link,
    `${vendor ? `"${vendor}" 거래 내역` : `"${project}" 결산보고서`} · ${r.count}건 · 지문 ${shortPrint(proof.fingerprint)}${options.showNames ? "" : " · 이름은 가림"}`,
    "이 링크는 회수하거나 만료시킬 수 없습니다. 받는 사람을 확인하고 보내세요.");
  return EXIT.ok;
}

export const share: Command = {
  about: "초대 링크, 지출 추가 링크, 결산보고서 공유 링크를 만든다",
  spec: { value: ["date", "amount", "item", "merchant", "purpose", "project", "budget", "payment", "payer", "memo", "vendor"], bool: ["names", "summary-only"] },
  help: `open-receipt share invite
open-receipt share add-link [--date --amount --item --merchant --purpose --project --budget --payment --payer --memo]
open-receipt share report [--project <사업> | --vendor <거래처>] [--names] [--summary-only]

  invite    함께 쓸 사람에게 보낼 초대 링크 (group invite와 같습니다).
  add-link  다른 결제자에게 보낼 "지출 추가 링크". 받은 사람이 열면 지출 추가 화면이 이 내용으로 채워집니다.
            링크는 화면을 채울 뿐 저장하지 않습니다. 영수증을 올리고 확정하는 것은 받은 사람입니다.
  report    결산보고서를 주소에 담은 읽기 전용 링크. 서버에 저장하지 않습니다.
            --names 결제자 이름과 요약 문장을 그대로 보여 줌 (기본은 가림), --summary-only 건별 내역을 뺌,
            --vendor 거래처 한 곳과의 거래만.

예시
  open-receipt share add-link --date 2026-11-18 --amount 26400 --item "행사 다과" --payment personal --payer "이회원" --project "자원봉사자 워크숍"
  open-receipt share report --project "자원봉사자 워크숍"
  open-receipt share report --vendor "다온마트" --json`,
  async run(ctx) {
    const { dev, out, args } = ctx;
    const sub = args._[1];
    if (sub === "invite") {
      if (!dev.meta.ws) throw new UsageError("단체 공간에 이어져 있지 않습니다. group create로 만드세요.");
      out.result({ invite: dev.inviteLink, locked: isLocked(dev.meta.ws) }, dev.inviteLink, isLocked(dev.meta.ws) ? "암호는 링크에 들어 있지 않습니다. 따로 알려 주세요." : "링크를 가진 사람은 기록을 읽고 고칠 수 있습니다. 함께 쓸 사람에게만 보내세요.");
      return EXIT.ok;
    }
    if (sub === "add-link") {
      const made = addLink(dev.server, prefillOf(args));
      if (made.changed.length) out.warn(`링크에 그대로 실리지 않은 칸이 있습니다 (너무 길면 잘립니다): ${made.changed.join(", ")}`);
      out.result({ link: made.link, fields: made.read, changed: made.changed }, made.link, "받은 사람이 열면 지출 추가 화면이 이 내용으로 채워집니다. 저장되지는 않습니다.");
      return made.changed.length ? EXIT.partial : EXIT.ok;
    }
    if (sub === "report") return reportLink(ctx);
    throw new UsageError("share 뒤에는 invite, add-link, report 가운데 하나가 옵니다.");
  },
};

export const sponsor: Command = {
  about: "후원자용 보기를 켜고 끄고, 링크를 본다",
  spec: { bool: ["names"] },
  help: `open-receipt sponsor on [--names] | off | link

  on    후원자용 보기를 켭니다. 동기화할 때 결산보고서와 가린 사진을 후원자 열쇠로 암호화해 올립니다.
        원본 사진과 구성원 열쇠는 후원자에게 가지 않습니다. --names를 붙이면 결제자 이름을 그대로 보여 줍니다 (기본은 가림).
  off   끕니다. 다음 동기화에서 서버의 후원자용 자료를 지웁니다.
  link  후원자에게 보낼 링크를 봅니다. 껐다 켜도 같은 링크입니다.

예시
  open-receipt sponsor on
  open-receipt sponsor link --json`,
  async run(ctx) {
    const { dev, out, args } = ctx;
    const sub = args._[1];
    if (!dev.meta.ws) throw new UsageError("후원자용 보기는 단체 공간에서 씁니다. group create로 먼저 만드세요. (혼자 쓰는 기기에서는 share report로 읽기 전용 링크를 만들 수 있습니다.)");
    const link = await dev.viewerLink();
    if (sub === "link") {
      out.result({ link, enabled: dev.settings.sponsorView, names: dev.settings.sponsorNames }, link, dev.settings.sponsorView ? "후원자용 보기가 켜져 있습니다." : "후원자용 보기가 꺼져 있습니다. 켜야 링크가 열립니다 (open-receipt sponsor on).");
      return EXIT.ok;
    }
    if (sub !== "on" && sub !== "off") throw new UsageError("sponsor 뒤에는 on, off, link 가운데 하나가 옵니다.");
    const on = sub === "on";
    dev.keep({ ...dev.settings, sponsorView: on, sponsorNames: on ? !!args.bool.names : dev.settings.sponsorNames });
    const s = await autoSync(ctx);
    out.result({ ok: true, enabled: on, names: dev.settings.sponsorNames, link, sync: s.sync },
      on ? `후원자용 보기를 켰습니다${dev.settings.sponsorNames ? " (결제자 이름 표시)" : " (이름은 가림)"}.` : "후원자용 보기를 껐습니다. 서버의 후원자용 자료를 지웁니다.",
      on ? `후원자에게 보낼 링크:\n  ${link}` : "",
      s.sync === null ? "아직 서버에 올리지 않았습니다 (--no-sync). open-receipt sync를 실행해야 반영됩니다." : "");
    return s.code;
  },
};
