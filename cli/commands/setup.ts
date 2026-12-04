// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 시작과 단체 공간: init, group create·join·status·invite·leave, sync.
 * 웹 앱의 "시작하기", 설정의 "단체 공간" 카드, 초대 링크 참여와 같은 일을 한다.
 */
import { members, shortPrint, summarize } from "@/lib/ledger";
import { EMPTY_SETTINGS, missingForStart, type Settings } from "@/lib/settings";
import { canOpen, NoSpaceError } from "@/lib/sync-client";
import { isLocked, newLockedWorkspace, newWorkspace, parseInvite, passwordProblem, unlockInvite } from "@/lib/sync-crypto";
import { UsageError } from "../args";
import { autoSync, summaryOf, syncLines, type Command, type Ctx } from "../context";
import { EXIT } from "../output";

const roleOf = (v: string | undefined): "submitter" | "approver" | null => {
  const t = (v ?? "").trim().toLowerCase();
  if (!t) return null;
  if (["submitter", "등록자", "올리는사람"].includes(t.replace(/\s+/g, ""))) return "submitter";
  if (["approver", "승인자", "승인하는사람"].includes(t.replace(/\s+/g, ""))) return "approver";
  throw new UsageError(`--role은 submitter(등록자) 또는 approver(승인자)입니다: ${v}`);
};

export const init: Command = {
  about: "이 기기를 시작한다 (단체 이름, 내 이름, 첫 사업)",
  beforeInit: true,
  spec: { value: ["org", "name", "role", "funder", "approver"], multi: ["project"] },
  help: `open-receipt init --org <단체> --name <내 이름> --project <사업> [--project <사업>]... [--role submitter|approver] [--funder <지원기관>] [--approver <승인자 이름>]

  이 기기의 공간을 시작합니다. 이미 시작한 공간이면 적은 값만 고치고 기록은 그대로 둡니다.

예시
  open-receipt init --org "다온 나눔모임" --name "김총무" --project "자원봉사자 워크숍"
  open-receipt --space 동아리 init --org "사진 동아리" --name "이회원" --project "가을 출사"`,
  async run({ dev, out, args }) {
    const prev = dev.settings.onboarded ? dev.settings : EMPTY_SETTINGS;
    const role = roleOf(args.value.role);
    const next: Settings = {
      ...prev,
      org: (args.value.org ?? prev.org).trim(), submitter: (args.value.name ?? prev.submitter).trim(),
      approver: (args.value.approver ?? prev.approver).trim(), funder: (args.value.funder ?? prev.funder).trim(),
      projects: [...new Set([...prev.projects, ...(args.multi.project ?? []).map((p) => p.trim()).filter(Boolean)])],
      role: role ?? prev.role, onboarded: true,
    };
    const miss = missingForStart(next);
    if (miss.length) throw new UsageError(`${miss.join(", ")}을(를) 적어 주세요 (--org, --name, --project).`);
    dev.keep(next);
    const sync = prev.onboarded ? await autoSync({ dev, out, args }) : { sync: null, code: EXIT.ok };
    out.result({ ok: true, org: next.org, name: next.submitter, role: next.role, projects: next.projects, home: dev.store.dir, sync: sync.sync },
      `${prev.onboarded ? "설정을 고쳤습니다" : "시작했습니다"}: ${next.org} · ${next.submitter} (${next.role === "approver" ? "승인자" : "등록자"})`,
      `사업·행사: ${next.projects.join(", ")}`,
      `저장 위치: ${dev.store.dir}`);
    return sync.code;
  },
};

function inviteOf(text: string) {
  const t = text.trim();
  const hash = t.includes("#") ? t.slice(t.indexOf("#")) : t;
  const ws = parseInvite(hash);
  if (!ws) throw new UsageError("초대 링크를 읽지 못했습니다. https://…/app#join=… 꼴의 링크를 통째로 따옴표 안에 넣어 주세요.");
  return ws;
}

async function create(ctx: Ctx) {
  const { dev, out, args } = ctx;
  if (dev.meta.ws) throw new UsageError("이 공간은 이미 단체 공간에 이어져 있습니다. 초대 링크는 group invite로 봅니다. 새로 만들려면 group leave로 끊거나 --space로 다른 공간을 쓰세요.");
  const pass = args.value.password ?? "";
  if (pass.trim()) { const p = passwordProblem(pass); if (p) throw new UsageError(p); }
  const ws = pass.trim() ? await newLockedWorkspace(pass) : newWorkspace();
  dev.link(ws, true);
  try {
    const s = (await dev.sync())!;
    out.result({ ok: true, invite: dev.inviteLink, locked: isLocked(ws), version: s.version, records: dev.list.length },
      `단체 공간을 만들었습니다${isLocked(ws) ? " (암호로 잠금)" : ""}. 기록 ${dev.list.length}건을 올렸습니다.`,
      "초대 링크 (함께 쓸 사람에게만 보내세요. 링크를 가진 사람은 기록을 읽고 고칠 수 있습니다):",
      `  ${dev.inviteLink}`,
      isLocked(ws) ? "암호는 링크에 들어 있지 않습니다. 다른 길로 따로 알려 주세요." : "");
    return EXIT.ok;
  } catch (e: any) {
    // 서버에 올리지 못했다. 열쇠는 이 기기에 남겨 두어, 다시 맞추면 그 공간이 만들어진다.
    out.warn(`${e?.message ?? e}`);
    out.result({ ok: false, invite: dev.inviteLink, locked: isLocked(ws), error: String(e?.message ?? e) },
      "단체 공간의 열쇠는 만들었지만 서버에 올리지 못했습니다. 연결을 확인한 뒤 open-receipt sync를 실행해 주세요.",
      `초대 링크: ${dev.inviteLink}`);
    return EXIT.network;
  }
}

async function join(ctx: Ctx) {
  const { dev, out, args } = ctx;
  if (!args._[2]) throw new UsageError("초대 링크를 적어 주세요: open-receipt group join \"https://…/app#join=…\"");
  if (dev.meta.ws) throw new UsageError("이 공간은 이미 단체 공간에 이어져 있습니다. 다른 단체 공간에는 --space로 공간을 따로 만들어 참여하세요.");
  const invite = inviteOf(args._[2]);
  let ws = invite;
  if (isLocked(invite)) {
    const pass = args.value.password ?? "";
    if (!pass) throw new UsageError("암호로 잠근 단체 공간입니다. --password로 암호를 적어 주세요.");
    ws = await unlockInvite(invite, pass);
  }
  // 참여하기 전에 이 열쇠로 열리는지 본다. 없는 공간은 만들지 않는다.
  const opened = await canOpen(ws, dev.api);
  if (opened === "wrong") {
    out.error(isLocked(invite) ? "암호가 맞지 않습니다. 초대한 분께 암호를 다시 확인해 주세요." : "이 초대 링크로는 단체 공간을 열 수 없습니다. 링크가 잘렸는지 확인하고 다시 받아 주세요.");
    out.result({ ok: false, reason: isLocked(invite) ? "wrong-password" : "wrong-link" });
    return EXIT.partial;
  }
  if (opened === "none") {
    out.error("이 초대 링크의 단체 공간을 찾지 못했습니다. 초대한 분께 링크를 다시 받아 주세요. (없는 공간을 새로 만들지 않았습니다.)");
    out.result({ ok: false, reason: "no-space" });
    return EXIT.partial;
  }
  if (opened === "error") {
    out.error("서버에 닿지 못해 초대 링크를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
    out.result({ ok: false, reason: "network" });
    return EXIT.network;
  }
  // 처음 쓰는 기기면 이름과 역할을 받는다. 단체 이름과 사업은 단체 공간에서 온다.
  const role = roleOf(args.value.role);
  const name = (args.value.name ?? dev.settings.submitter).trim();
  if (!name) throw new UsageError("이 기기에서 쓸 이름을 --name으로 적어 주세요. 기록과 승인에 이 이름이 남습니다.");
  const before = dev.list.length;
  dev.keep({ ...dev.settings, submitter: name, role: role ?? dev.settings.role, onboarded: true });
  dev.link(ws);
  try {
    const s = (await dev.sync({ mustExist: true }))!;
    for (const l of syncLines(s)) out.note(l);
    out.result({ ok: true, org: dev.settings.org, name, role: dev.settings.role, projects: dev.settings.projects, records: dev.list.length, kept: before, sync: summaryOf(s) },
      `${dev.settings.org || "단체 공간"}에 참여했습니다: ${name} (${dev.settings.role === "approver" ? "승인자" : "등록자"})`,
      `기록 ${dev.list.length}건${before ? ` (이 기기에 있던 ${before}건은 지우지 않고 합쳤습니다)` : ""}. 사업·행사: ${dev.settings.projects.join(", ") || "없음"}`);
    return s.failedUploads ? EXIT.partial : EXIT.ok;
  } catch (e: any) {
    dev.leave();
    out.error(String(e?.message ?? e));
    out.result({ ok: false, reason: e instanceof NoSpaceError ? "no-space" : "sync-failed", error: String(e?.message ?? e) });
    return e instanceof NoSpaceError ? EXIT.partial : EXIT.network;
  }
}

async function status({ dev, out }: Ctx) {
  const ws = dev.meta.ws;
  const sum = await summarize(dev.ledger);
  const who = members(dev.ledger);
  out.result({
    linked: !!ws, locked: isLocked(ws), server: dev.server, version: dev.meta.version, syncedAt: dev.meta.syncedAt || null,
    org: dev.settings.org, name: dev.settings.submitter, role: dev.settings.role, projects: dev.projects, records: dev.list.length,
    members: who.map((m) => ({ name: m.name, role: m.role, entries: m.entries, lastAt: m.lastAt, me: m.key === dev.led.me?.key })),
    ledger: { head: sum.head, print: shortPrint(sum.head), entries: sum.entries, devices: sum.devices },
  },
    ws ? `단체 공간에 이어져 있습니다${isLocked(ws) ? " (암호로 잠금)" : ""} · 서버 ${dev.server}` : "혼자 쓰는 공간입니다 (단체 공간에 이어져 있지 않음).",
    ws ? `마지막 동기화: ${dev.meta.syncedAt ? new Date(dev.meta.syncedAt).toLocaleString("ko-KR") : "아직 없음"} · 문서 버전 ${dev.meta.version}` : "",
    `${dev.settings.org || "단체 이름 없음"} · ${dev.settings.submitter || "이름 없음"} (${dev.settings.role === "approver" ? "승인자" : "등록자"}) · 기록 ${dev.list.length}건`,
    who.length ? `서명한 기기 ${who.length}대: ${who.map((m) => `${m.name || "이름 없음"}(${m.role === "approver" ? "승인자" : "등록자"}, ${m.entries}줄${m.key === dev.led.me?.key ? ", 이 기기" : ""})`).join(", ")}` : "",
    `원장 지문 ${shortPrint(sum.head)} · 서명 ${sum.entries}줄`);
  return EXIT.ok;
}

export const group: Command = {
  about: "단체 공간을 만들고, 참여하고, 상태를 본다",
  spec: { value: ["password", "name", "role"] },
  beforeInit: true,
  help: `open-receipt group create [--password <암호>]
open-receipt group join "<초대 링크>" [--password <암호>] [--name <내 이름>] [--role submitter|approver]
open-receipt group status | invite | leave

  create  단체 공간을 만들고 이 기기의 기록을 올린 뒤 초대 링크를 보여 줍니다. 암호를 주면 링크만으로는 열 수 없습니다.
  join    초대 링크로 참여합니다. 참여 전에 링크(와 암호)가 맞는지 확인하고, 없는 공간은 만들지 않습니다.
          이 기기에 있던 기록은 지우지 않고 합칩니다. 처음 쓰는 기기면 --name이 필요합니다.
  status  연결, 마지막 동기화, 서명한 기기를 봅니다.
  invite  초대 링크를 다시 봅니다.
  leave   이 기기의 연결만 끊습니다. 기록은 이 기기에 남고, 서버의 단체 공간도 그대로입니다.

예시
  open-receipt group create
  open-receipt group create --password "가을소풍2026"
  open-receipt --space 동아리 group join "https://open-receipt.org/app#join=…" --name "이회원"`,
  async run(ctx) {
    const { dev, out, args } = ctx;
    const sub = args._[1];
    if (sub === "join") return join(ctx);
    if (!dev.settings.onboarded) throw new UsageError("먼저 open-receipt init으로 이 기기를 시작하거나, group join으로 초대 링크에 참여하세요.");
    if (sub === "create") return create(ctx);
    if (sub === "status") return status(ctx);
    if (sub === "invite") {
      if (!dev.meta.ws) throw new UsageError("단체 공간에 이어져 있지 않습니다. group create로 만드세요.");
      out.result({ invite: dev.inviteLink, locked: isLocked(dev.meta.ws) }, dev.inviteLink, isLocked(dev.meta.ws) ? "암호는 링크에 들어 있지 않습니다. 따로 알려 주세요." : "");
      return EXIT.ok;
    }
    if (sub === "leave") {
      if (!dev.meta.ws) throw new UsageError("단체 공간에 이어져 있지 않습니다.");
      dev.leave();
      out.result({ ok: true, records: dev.list.length }, `이 기기의 연결을 끊었습니다. 기록 ${dev.list.length}건은 이 기기에 그대로 있습니다.`);
      return EXIT.ok;
    }
    throw new UsageError("group 뒤에는 create, join, status, invite, leave 가운데 하나가 옵니다.");
  },
};

export const sync: Command = {
  about: "단체 공간과 지금 맞춘다",
  spec: {},
  help: `open-receipt sync

  다른 기기가 올린 기록과 승인을 받고, 이 기기의 변경을 올립니다. 다른 기기가 먼저 올렸으면 다시 받아 합칩니다.
  후원자용 보기를 켜 두었으면 후원자용 자료(결산보고서와 가린 사진)도 이때 올라갑니다.

예시
  open-receipt sync
  open-receipt sync --json`,
  async run({ dev, out }) {
    if (!dev.meta.ws) throw new UsageError("단체 공간에 이어져 있지 않습니다. group create나 group join을 먼저 하세요.");
    const s = (await dev.sync())!;
    const lines = syncLines(s);
    out.result({ ...summaryOf(s), records: dev.list.length, changed: s.changed, ledgerProblems: s.ledgerProblems.length }, `동기화했습니다. 기록 ${dev.list.length}건 · 문서 버전 ${s.version}`, ...lines, s.ledgerProblems.length ? `서명 원장에서 문제 ${s.ledgerProblems.length}건을 발견했습니다. 문제가 있는 원장은 받지 않았습니다.` : "");
    return s.failedUploads ? EXIT.partial : EXIT.ok;
  },
};
