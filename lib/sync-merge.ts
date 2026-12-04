// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 단체 공간에서 두 기기의 기록을 합치는 규칙. 서버 없이 테스트할 수 있는 순수 함수만 둔다.
 *
 * - 같은 id의 기록은 칸 단위로 합친다. 바탕은 updatedAt이 더 최근인 쪽이고, 다른 쪽이 더 나중에 고친 칸은 그 값을 쓴다.
 * - 지운 기록은 삭제 기록(tombstone)으로 남겨, 다른 기기의 옛 사본이 되살리지 못하게 한다.
 *   단, 지운 뒤에 다른 기기에서 다시 고친 기록은 살린다.
 * - 사진은 문서에 넣지 않고 IMAGE_REF 표시만 둔다. 사진은 건별로 따로 올린다.
 * - 증빙은 세 칸으로 나눠 합친다: 종류와 사진(evidence.main), 사유(evidence.reason), 함께 묶은 자료(evidence.extra).
 *   한 사람이 자료를 붙이는 동안 다른 사람이 사유를 고쳐도 둘 다 남는다. 자료는 한 장씩 따로 합친다.
 */
import { evidenceLabel } from "./csv";
import { fieldLabel, showValue } from "./history";
import { isPhoto, mapPhotos, photosOf } from "./photos";
import { withStatus } from "./status";
import type { Ledger } from "./ledger";
import type { Attachment, Evidence, Expense } from "./types";

/** 삭제 기록: 지운 기록의 id → 지운 시각. 다른 기기에서 되살아나지 않게 한다. */
export type Tombstones = Record<string, string>;
export interface SharedSettings {
  org: string;
  projects: string[];
  funder: string;
  approver: string;
  /** 후원자용 보기 링크를 켰는지 */
  sponsorView?: boolean;
  /** 후원자용 보기에서 사람 이름을 보여 줄지 */
  sponsorNames?: boolean;
  /** 등록자도 승인할 수 있게 할지 */
  submitterApproves?: boolean;
  /** 예산: 사업 이름 → 예산 항목 → 금액 */
  budgets?: Record<string, Record<string, number>>;
  /** 마감한 사업 (lib/closing.ts). 다른 설정과 달리 사업마다 나중 것이 남도록 따로 합친다 */
  closed?: Record<string, { at: string; by: string; open?: boolean }>;
  /** 단체가 쓰는 예산 항목 목록 (lib/categories.ts) */
  categories?: string[];
  /** 후원자용 보기 링크의 차수. 없으면 0. 두 기기의 값이 다르면 큰 쪽이 남는다 (lib/sync-crypto.ts의 viewerWorkspace) */
  sponsorEpoch?: number;
}
export interface SyncDoc {
  v: 1;
  expenses: Expense[];
  tombstones: Tombstones;
  shared: SharedSettings;
  sharedAt: string;
  /** 기기별 서명 원장. 모든 구성원 기기가 사본을 가진다. */
  ledger?: Ledger;
}
/** 기기 시계가 서버보다 이만큼 넘게 앞서 찍은 시각은 믿지 않는다. */
export const FUTURE_SLACK_MS = 5 * 60_000;
/**
 * 서버 시각보다 한참 뒤로 찍힌 시각을 서버 시각으로 되돌린다.
 * 시계가 빠른 기기가 고친 값에는 "미래"의 시각이 찍혀, 다른 기기가 나중에 아무리 고쳐도 계속 이겼다.
 * 서버와 맞출 때마다 이런 시각을 서버의 지금으로 끌어내리면, 그 뒤에 고친 값이 정상적으로 이긴다.
 */
export function clampFuture(list: Expense[], serverNow: string): Expense[] {
  const limit = time(serverNow) + FUTURE_SLACK_MS;
  if (!time(serverNow)) return list;
  const late = (s?: string) => time(s) > limit;
  return list.map((e) => {
    const stamps = Object.entries(e.fieldAt ?? {});
    if (!late(e.updatedAt) && !stamps.some(([, at]) => late(at))) return e;
    return { ...e, updatedAt: late(e.updatedAt) ? serverNow : e.updatedAt, ...(stamps.length ? { fieldAt: Object.fromEntries(stamps.map(([f, at]) => [f, late(at) ? serverNow : at])) } : {}) };
  });
}

/** 서버가 한 번에 받는 문서(암호문)의 길이. 서버(lib/sync-store.ts)와 기기가 같은 값을 쓴다. */
export const DOC_LIMIT = 3_000_000;

/**
 * 문서에 싣기 전에 기록을 가볍게 한다: 검색 결과 가운데 "확인할 자료"에 실제로 연결된 것만 남기고,
 * 화면에 쓰지 않는 긴 설명은 뺀다. 지출 한 건에 검색 결과 여덟 건의 설명이 붙어 있어 기록의 절반을 차지했다.
 */
export function slimGuidance(list: Expense[]): Expense[] {
  return list.map((e) => {
    // 합치기 되돌리기용 사본(mergedFrom)에 든 기록도 같은 방식으로 가볍게 한다.
    const kept = e.mergedFrom?.records?.length ? slimGuidance(e.mergedFrom.records) : undefined;
    const base = kept && kept.some((r, i) => r !== e.mergedFrom!.records[i]) ? { ...e, mergedFrom: { ...e.mergedFrom!, records: kept } } : e;
    if (!base.guidance?.sources.length) return base;
    const used = new Set(base.guidance.checklist.map((c) => c.sourceUrl));
    const sources = base.guidance.sources.filter((s) => used.has(s.url)).map((s) => (s.description ? { ...s, description: "" } : s));
    return sources.length === base.guidance.sources.length && sources.every((s, i) => s === base.guidance!.sources[i]) ? base : { ...base, guidance: { ...base.guidance, sources } };
  });
}

/** 영수증 이미지는 따로 올리므로 문서에는 자리표시만 둔다. */
export const IMAGE_REF = "sync:image";

const time = (s?: string) => (s ? Date.parse(s) || 0 : 0);

/** 내용에 해당하는 칸. 승인자가 본 내용이 바뀌었는지 따질 때도 이 목록을 쓴다. */
const CONTENT = ["date", "item", "amount", "merchant", "purpose", "project", "budgetCategory", "paymentMethod", "payer", "reimbursement", "evidence", "summary"] as const;
/**
 * 칸 단위로 합치는 칸. 승인(approvedBy, approvedAt)은 한 덩어리로, 증빙은 세 칸으로 따로 다룬다.
 * mergedFrom(합치기 되돌리기용 사본)은 내용이 아니지만, 합친 쪽·되돌린 쪽·승인한 쪽의 것이 남도록 칸처럼 합친다.
 */
const FIELDS = [...CONTENT.filter((f) => f !== "evidence"), "confirmed", "submittedBy", "guidance", "returned", "mergedFrom"] as const;
/** 두 기기가 함께 고쳤을 때 덮인 값을 이력에 적지 않는 칸 */
const QUIET = ["confirmed", "submittedBy", "guidance", "returned", "mergedFrom"];
const APPROVAL = "approvedBy";
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const bare = (e: Expense) => JSON.stringify({ ...e, updatedAt: undefined, fieldAt: undefined });

/* ---------- 증빙의 세 칸 ---------- */
/** 예전 기기가 쓰는 증빙 시각의 이름. 새 기기도 세 칸 가운데 가장 늦은 시각을 여기에 함께 적는다 */
const EVIDENCE = "evidence";
/** 종류, 사진, 대체 자료 종류, 서류 종류 */
const EV_MAIN = "evidence.main";
const EV_REASON = "evidence.reason";
/** 함께 묶은 자료 목록 */
const EV_EXTRA = "evidence.extra";
const EV_PARTS = [EV_MAIN, EV_REASON, EV_EXTRA] as const;
type EvPart = (typeof EV_PARTS)[number];
/** 자료 한 장을 붙인 시각과 뗀 시각의 이름. 뗀 자료가 다른 기기의 옛 사본에서 되살아나지 않게 뗀 시각을 남긴다 */
const attachedKey = (id: string) => `${EV_EXTRA}+${id}`;
const detachedKey = (id: string) => `${EV_EXTRA}-${id}`;
const isExtraMark = (k: string) => k.startsWith(`${EV_EXTRA}+`) || k.startsWith(`${EV_EXTRA}-`);
const later = (a = "", b = "") => (time(b) > time(a) ? b : a);

const mainOf = (ev: Evidence) => ({ kind: ev.kind, image: ev.image, original: ev.original, altType: ev.altType, docType: ev.docType });
const partOf = (e: Expense, p: EvPart): unknown => (p === EV_MAIN ? mainOf(e.evidence) : p === EV_REASON ? e.evidence.reason ?? "" : e.evidence.extra ?? []);

/**
 * 예전 기기가 증빙을 마지막으로 고친 사본인지. 그렇다면 그 시각을, 아니면 ""를 돌려준다.
 * 예전 기기는 세 칸을 모르고 `evidence` 한 칸에만 시각을 적으므로, 그 시각이 세 칸의 어느 것보다 늦다.
 */
function wholeEvidenceAt(fieldAt?: Record<string, string>): string {
  const whole = fieldAt?.[EVIDENCE] ?? "";
  return whole && EV_PARTS.every((p) => time(whole) > time(fieldAt?.[p])) ? whole : "";
}
/**
 * 증빙 세 칸의 시각. `evidence`만 있는 예전 기록은 세 칸이 모두 그 시각인 것으로 읽는다.
 * 세 칸의 시각이 있어도 예전 기기가 그 뒤에 증빙을 고쳤으면(`evidence`가 더 늦으면) 역시 세 칸 모두 그 시각이다.
 */
export function evidenceStamps(fieldAt?: Record<string, string>): Record<EvPart, string> {
  const whole = wholeEvidenceAt(fieldAt);
  const at = (p: EvPart) => whole || (fieldAt?.[p] ?? "");
  return { [EV_MAIN]: at(EV_MAIN), [EV_REASON]: at(EV_REASON), [EV_EXTRA]: at(EV_EXTRA) };
}
/** 세 칸의 시각을 적는다. 예전 기기가 읽을 수 있게 가장 늦은 시각을 `evidence`로도 적는다. */
function writeEvidenceStamps(fieldAt: Record<string, string>, stamps: Record<EvPart, string>): void {
  let latest = "";
  for (const p of EV_PARTS) {
    if (stamps[p]) fieldAt[p] = stamps[p];
    else delete fieldAt[p];
    latest = later(latest, stamps[p]);
  }
  if (latest) fieldAt[EVIDENCE] = latest;
}

/**
 * 바뀐 기록에 시각을 찍는다. 이전 목록과 내용이 같은 기록은 그대로 둔다.
 * 이미 있던 기록을 고쳤으면 어느 칸이 바뀌었는지도 칸별 시각(fieldAt)에 적는다.
 */
export function touchChanged(prev: Expense[], next: Expense[], now = new Date().toISOString()): Expense[] {
  const before = new Map(prev.map((e) => [e.id, e]));
  return next.map((e) => {
    const old = before.get(e.id);
    if (old && bare(old) === bare(e) && e.updatedAt) return e;
    if (!old) return { ...e, updatedAt: now };
    const fieldAt = { ...(e.fieldAt ?? {}) };
    for (const f of FIELDS) if (!same(old[f], e[f])) fieldAt[f] = now;
    // 증빙은 바뀐 칸에만 시각을 찍는다. 자료는 한 장씩, 붙인 시각과 뗀 시각을 따로 적는다.
    const changed = EV_PARTS.filter((p) => !same(partOf(old, p), partOf(e, p)));
    if (changed.length) {
      const stamps = evidenceStamps(fieldAt);
      for (const p of changed) stamps[p] = now;
      writeEvidenceStamps(fieldAt, stamps);
      const was = new Set((old.evidence.extra ?? []).map((a) => a.id)), is = new Set((e.evidence.extra ?? []).map((a) => a.id));
      for (const id of is) if (!was.has(id)) fieldAt[attachedKey(id)] = now;
      for (const id of was) if (!is.has(id)) fieldAt[detachedKey(id)] = now;
    }
    if (!same([old.approvedBy, old.approvedAt], [e.approvedBy, e.approvedAt])) fieldAt[APPROVAL] = now;
    return { ...e, updatedAt: now, ...(Object.keys(fieldAt).length ? { fieldAt } : {}) };
  });
}

/**
 * 같은 기록의 두 사본을 칸 단위로 합친다.
 *
 * 바탕은 더 최근에 바뀐 사본(win)이다. 다른 사본(lose)이 어떤 칸을 win보다 나중에 고쳤다는 표시(fieldAt)가 있으면
 * 그 칸만 lose의 값으로 바꾼다. 그래서 총무가 목적을 고치고 승인자가 예산 항목을 고쳐도 둘 다 남는다.
 * 같은 칸을 둘 다 고쳤으면 나중에 고친 쪽이 남는다.
 *
 * 승인은 승인자가 본 내용에 대한 것이다. 합친 내용이 승인한 쪽이 갖고 있던 내용과 다르면 승인을 풀고 이력을 남긴다.
 */
export function mergeRecord(win: Expense, lose: Expense): { expense: Expense; mixed: boolean } {
  const stamp = (e: Expense, f: string) => time(e.fieldAt?.[f]);
  const out: any = { ...win, aiDrafted: [...win.aiDrafted] };
  const fieldAt: Record<string, string> = { ...(win.fieldAt ?? {}) };
  let mixed = false;
  const takes = (f: string) => stamp(lose, f) > 0 && stamp(lose, f) > stamp(win, f);
  // 두 기기가 같은 칸을 서로 다르게 고쳤으면 한쪽 값은 덮인다. 무엇이 남고 무엇이 덮였는지 이력에 적어 둔다.
  const clashes: { at: string; by: string; text: string }[] = [];
  for (const f of FIELDS) {
    if (stamp(win, f) > 0 && stamp(lose, f) > 0 && !same(win[f], lose[f]) && !QUIET.includes(f)) {
      const [kept, dropped] = takes(f) ? [lose, win] : [win, lose];
      const a = showValue(kept, f), b = showValue(dropped, f);
      if (a !== b) clashes.push({ at: kept.fieldAt![f], by: "동기화", text: `${fieldLabel(f)}: 두 기기에서 함께 고쳐 나중에 고친 값(${a})을 남겼습니다. 덮인 값: ${b}` });
    }
    if (!takes(f)) continue;
    fieldAt[f] = lose.fieldAt![f];
    if (same(win[f], lose[f])) continue;
    out[f] = lose[f];
    mixed = true;
    // AI가 채운 값이라는 표시도 값을 가져온 쪽을 따른다.
    out.aiDrafted = out.aiDrafted.filter((k: string) => k !== f);
    if (lose.aiDrafted.includes(f)) out.aiDrafted.push(f);
  }
  // 증빙: 세 칸을 따로 본다. lose가 증빙에 시각을 남긴 적이 없으면 win의 것을 그대로 둔다.
  const loseMarks = Object.keys(lose.fieldAt ?? {}).some((k) => k === EVIDENCE || k.startsWith(`${EVIDENCE}.`));
  if (loseMarks) {
    const ws = evidenceStamps(win.fieldAt), ls = evidenceStamps(lose.fieldAt);
    const evidence: Evidence = { ...win.evidence };
    const stamps = { ...ws };
    for (const p of [EV_MAIN, EV_REASON] as const) {
      const differ = !same(partOf(win, p), partOf(lose, p));
      const take = time(ls[p]) > 0 && time(ls[p]) > time(ws[p]);
      if (differ && time(ws[p]) > 0 && time(ls[p]) > 0) {
        const [kept, dropped] = take ? [lose, win] : [win, lose];
        const show = (e: Expense) => (p === EV_MAIN ? evidenceLabel({ ...e, evidence: { ...e.evidence, extra: undefined } }) : e.evidence.reason?.trim() || "없음");
        const a = show(kept), b = show(dropped);
        if (a !== b) clashes.push({ at: take ? ls[p] : ws[p], by: "동기화", text: `${p === EV_MAIN ? "증빙" : "증빙 사유"}: 두 기기에서 함께 고쳐 나중에 고친 값(${a})을 남겼습니다. 덮인 값: ${b}` });
      }
      if (!take) continue;
      stamps[p] = ls[p];
      if (!differ) continue;
      if (p === EV_MAIN) Object.assign(evidence, mainOf(lose.evidence));
      else evidence.reason = lose.evidence.reason;
      mixed = true;
    }
    // 자료는 한 장씩 합친다: 양쪽에서 붙인 자료는 모두 남고, 뗀 자료는 뗀 시각이 붙인 시각보다 나중일 때만 빠진다.
    const marks: Record<string, string> = {};
    for (const src of [win.fieldAt ?? {}, lose.fieldAt ?? {}]) for (const [k, at] of Object.entries(src)) if (isExtraMark(k)) marks[k] = later(marks[k], at);
    const wholeAt = { win: wholeEvidenceAt(win.fieldAt), lose: wholeEvidenceAt(lose.fieldAt) };
    const lists = { win: win.evidence.extra ?? [], lose: lose.evidence.extra ?? [] };
    const has = { win: new Set(lists.win.map((a) => a.id)), lose: new Set(lists.lose.map((a) => a.id)) };
    const extra: Attachment[] = [];
    for (const side of ["win", "lose"] as const) {
      const other = side === "win" ? "lose" : "win";
      for (const a of lists[side]) {
        if (side === "lose" && has.win.has(a.id)) continue; // 양쪽에 다 있으면 win의 것을 쓴다
        // 붙인 시각: 표시가 없으면, 예전 기기가 통째로 적은 사본은 그 시각, 그 밖에는 처음부터 있던 것(0)으로 본다.
        const attachedAt = later(marks[attachedKey(a.id)], has[other].has(a.id) ? "" : wholeAt[side]);
        // 예전 기기는 뗀 시각을 남기지 않는다. 예전 기기가 증빙을 고친 사본에 이 자료가 없고, 그 시각이 붙인 시각보다 늦으면 뗀 것으로 본다.
        if (!has[other].has(a.id) && time(wholeAt[other]) > time(attachedAt)) marks[detachedKey(a.id)] = later(marks[detachedKey(a.id)], wholeAt[other]);
        if (time(marks[detachedKey(a.id)]) > time(attachedAt)) continue;
        extra.push(a);
      }
    }
    stamps[EV_EXTRA] = later(ws[EV_EXTRA], ls[EV_EXTRA]);
    if (!same(extra.map((a) => a.id), lists.win.map((a) => a.id))) {
      evidence.extra = extra.length ? extra : undefined;
      mixed = true;
    }
    out.evidence = evidence;
    writeEvidenceStamps(fieldAt, stamps);
    Object.assign(fieldAt, marks);
  }
  let approvedFrom = win;
  if (takes(APPROVAL)) {
    fieldAt[APPROVAL] = lose.fieldAt![APPROVAL];
    if (!same([win.approvedBy, win.approvedAt], [lose.approvedBy, lose.approvedAt])) {
      out.approvedBy = lose.approvedBy;
      out.approvedAt = lose.approvedAt;
      approvedFrom = lose;
      mixed = true;
    }
  }
  // 이력은 양쪽 것을 모두 남긴다.
  const seen = new Set<string>();
  const log = [...(win.log ?? []), ...(lose.log ?? []), ...clashes].filter((l) => { const k = `${l.at}|${l.by}|${l.text}`; if (seen.has(k)) return false; seen.add(k); return true; }).sort((x, y) => x.at.localeCompare(y.at));
  if (log.length) out.log = log.slice(-20);
  // 사진은 기기에 따라 자리표시일 수 있으므로, 사진이 있는지만 견준다.
  const seenBy = (e: Expense, f: (typeof CONTENT)[number]) =>
    f === "evidence" ? { ...e.evidence, image: !!e.evidence.image, extra: (e.evidence.extra ?? []).map((a) => ({ id: a.id, label: a.label })) } : e[f];
  if (mixed && out.approvedBy && CONTENT.some((f) => !same(seenBy(out, f), seenBy(approvedFrom, f)))) {
    const at = [win.updatedAt, lose.updatedAt].sort().at(-1) ?? "";
    out.log = [...(out.log ?? []), { at, by: out.approvedBy, text: `승인한 뒤 다른 기기에서 내용이 바뀌어 승인이 풀렸습니다 (이전 승인: ${out.approvedBy})` }].slice(-20);
    out.approvedBy = undefined;
    out.approvedAt = undefined;
  }
  if (Object.keys(fieldAt).length) out.fieldAt = fieldAt;
  return { expense: out as Expense, mixed };
}

/**
 * 두 기기의 기록을 합친다. 같은 기록은 칸 단위로 합치고(mergeRecord), 삭제는 삭제 이후에 바뀌지 않았을 때만 적용한다.
 * merged에는 양쪽 수정이 섞여 어느 쪽 사본과도 달라진 기록의 id가 담긴다.
 */
export function mergeExpenses(local: Expense[], remote: Expense[], localTombs: Tombstones, remoteTombs: Tombstones): { expenses: Expense[]; tombstones: Tombstones; merged: string[] } {
  const tombstones: Tombstones = { ...remoteTombs };
  for (const [id, at] of Object.entries(localTombs)) if (time(at) > time(tombstones[id])) tombstones[id] = at;
  const byId = new Map<string, Expense>();
  const merged: string[] = [];
  for (const e of remote) byId.set(e.id, e);
  for (const e of local) {
    const other = byId.get(e.id);
    if (!other) { byId.set(e.id, e); continue; }
    const [win, lose] = time(e.updatedAt) >= time(other.updatedAt) ? [e, other] : [other, e];
    const m = mergeRecord(win, lose);
    byId.set(e.id, m.expense);
    if (m.mixed) merged.push(e.id);
  }
  const expenses: Expense[] = [];
  for (const e of byId.values()) {
    const deletedAt = tombstones[e.id];
    if (deletedAt && time(deletedAt) >= time(e.updatedAt)) continue;
    if (deletedAt) delete tombstones[e.id]; // 삭제 뒤에 다시 고친 기록은 살린다
    expenses.push(withStatus(e));
  }
  return { expenses, tombstones, merged: merged.filter((id) => expenses.some((e) => e.id === id)) };
}

/** 문서에 넣을 때 이미지를 자리표시로 바꾼다. */
export function stripImages(list: Expense[]): Expense[] {
  // "local:image"는 사진을 아직 불러오지 못한 기기의 표시다. 다른 기기에는 자리표시로 넘긴다.
  return list.map((e) => mapPhotos(e, (img) => (isPhoto(img) || img === "local:image" ? IMAGE_REF : img)));
}
/** 내려받은 문서의 자리표시를 이 기기가 가진 이미지로 되돌린다. 없는 것은 자리표시로 남는다. have의 키는 사진 이름(lib/photos.ts)이다. */
export function restoreImages(list: Expense[], have: Map<string, string>): Expense[] {
  return list.map((e) => mapPhotos(e, (img, key) => (img === IMAGE_REF && have.has(key) ? have.get(key) : img)));
}
/** 이 기기가 가진 사진 전부 (사진 이름 → 사진). 영수증과 함께 묶은 자료를 모두 담는다. */
export function imagesOf(list: Expense[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const e of list) for (const p of photosOf(e)) m.set(p.key, p.image);
  return m;
}

/**
 * 동기화하는 사이에 이 기기에서 바뀐 것을 동기화 결과 위에 되살린다.
 *
 * 동기화는 시작할 때의 기록(before)을 서버와 합쳐 결과(synced)를 낸다. 사진을 올리느라 몇 초씩 걸리기도 하는데,
 * 그 사이에 사람이 기록을 적거나 고치거나 지우면(now) 결과에는 그 변경이 없다. 결과로 그대로 덮어쓰면 방금 적은 기록이 사라진다.
 * 그래서 그 사이에 새로 생겼거나 바뀐 기록은 이 기기의 것을 남기고, 지운 기록은 결과에서도 뺀다.
 * 바뀌었는지는 같은 객체인지로 본다 (기록을 고칠 때마다 새 객체를 만든다).
 * dirty가 true면 다음 동기화에서 이 변경을 올려야 한다.
 */
export function keepLocalEdits(before: Expense[], now: Expense[], synced: Expense[]): { expenses: Expense[]; dirty: boolean } {
  if (now === before) return { expenses: synced, dirty: false };
  const was = new Map(before.map((e) => [e.id, e]));
  const have = new Set(now.map((e) => e.id));
  const touched = new Map(now.filter((e) => was.get(e.id) !== e).map((e) => [e.id, e]));
  const gone = new Set(before.filter((e) => !have.has(e.id)).map((e) => e.id));
  if (!touched.size && !gone.size) return { expenses: synced, dirty: false };
  const inSynced = new Set(synced.map((e) => e.id));
  return {
    expenses: [...synced.filter((e) => !gone.has(e.id)).map((e) => touched.get(e.id) ?? e), ...[...touched.values()].filter((e) => !inSynced.has(e.id))],
    dirty: true,
  };
}
