// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 적던 지출. 지출 추가 화면에서 아직 확정하지 않은 내용을 탭이 살아 있는 동안 보관한다.
 *
 * 지출 추가 화면을 떠나는 모든 길(그만두기의 "나중에 이어 쓰기", 뒤로 가기, 하단 링크, 새로 고침)에서 남기고,
 * 목록으로 돌아오면 "작성하던 지출이 있습니다"로 이어 쓰게 한다.
 *
 * - 탭마다 한 건이다. 칸 값·메모·단계·가림 상자는 탭의 sessionStorage에, 올린 사진은 사진 보관함(IndexedDB)의 임시 자리에 둔다.
 *   탭을 닫으면 사라진다. localStorage에 두지 않는 까닭은 가리기 전의 사진이 기기에 오래 남지 않게 하려는 것이다.
 * - 기록이 아니다. 지출 건수와 합계에 들어가지 않고, 다른 탭과 다른 기기에는 보이지 않는다.
 * - 에이전트 실행은 이어지지 않는다. 그때까지 화면에 반영된 값만 남고, 이어 쓰면 직접 입력이나 올리기 단계가 열린다 (resumeStep).
 * - 깨진 값은 없는 것으로 읽는다.
 *
 * 저장소는 KV(sessionStorage)와 ImageBag으로 받아 테스트에서는 메모리 구현을 쓴다.
 */
import type { Box } from "./mask";
import type { ImageBag } from "./originals";
import { parseRoute, type Route } from "./route";
import { newExpense } from "./status";
import type { KV } from "./storage";
import type { Expense, PaymentMethod, Reimbursement } from "./types";

export const UNSAVED_KEY = "open-receipt:unsaved:v1";
/** 이 탭의 이름표를 적어 두는 자리. 사진의 임시 이름에 쓴다 */
export const TAB_KEY = "open-receipt:tab";

/** 지출 추가 화면의 단계 */
export const ADD_STEPS = ["upload", "alt", "mask", "agent", "edit", "saved", "attach"] as const;
export type AddStep = (typeof ADD_STEPS)[number];

export interface Unsaved {
  /** 적던 칸 값. 사진은 들어 있지 않다 (사진은 임시 자리에 따로 둔다). 확정과 승인은 늘 풀려 있다 */
  expense: Expense;
  /** 에이전트에게 전하려던 메모 */
  memo: string;
  /** 떠날 때의 단계 */
  step: AddStep;
  /** 사진 위에 그린 가림 상자 (0~1 비율 좌표) */
  boxes: Box[];
  /** 올린 사진이 임시 자리에 있는지 */
  hasPhoto: boolean;
  /** 온 곳. 그만두거나 저장한 뒤 돌아갈 화면. 모르면 null */
  origin: Route | null;
  /** 보관한 시각 */
  savedAt: string;
}

const TEXT = ["date", "item", "merchant", "purpose", "project", "budgetCategory", "payer", "summary"] as const;
const PAY: PaymentMethod[] = ["org_card", "transfer", "personal", "cash"];
const REIMB: Reimbursement[] = ["needed", "not_needed", "unknown"];
const str = (v: unknown, max = 1000) => (typeof v === "string" ? v.slice(0, max) : "");
const unit = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null);

/** 보관할 칸 값만 남긴다. 사진, 확정, 승인, 이력처럼 적던 지출에 없어야 할 것은 버린다. */
function cleanExpense(raw: unknown): Expense {
  const r = (raw && typeof raw === "object" ? raw : {}) as any;
  const ev = (r.evidence && typeof r.evidence === "object" ? r.evidence : {}) as any;
  const out: Partial<Expense> = {};
  if (typeof r.id === "string" && r.id) out.id = r.id.slice(0, 100);
  for (const f of TEXT) out[f] = str(r[f]);
  out.amount = typeof r.amount === "number" && Number.isFinite(r.amount) ? r.amount : null;
  out.paymentMethod = PAY.includes(r.paymentMethod) ? r.paymentMethod : null;
  out.reimbursement = REIMB.includes(r.reimbursement) ? r.reimbursement : "unknown";
  out.submittedBy = str(r.submittedBy, 60);
  out.aiDrafted = Array.isArray(r.aiDrafted) ? r.aiDrafted.filter((x: unknown) => typeof x === "string").slice(0, 30) : [];
  out.evidence = {
    kind: ev.kind === "receipt" || ev.kind === "alternative" ? ev.kind : "none",
    ...(str(ev.altType, 60) ? { altType: str(ev.altType, 60) } : {}),
    ...(str(ev.reason) ? { reason: str(ev.reason) } : {}),
    ...(str(ev.docType, 60) ? { docType: str(ev.docType, 60) } : {}),
  };
  if (r.guidance && typeof r.guidance === "object" && Array.isArray(r.guidance.sources) && Array.isArray(r.guidance.checklist)) out.guidance = r.guidance;
  return newExpense(out);
}
function cleanBoxes(raw: unknown): Box[] {
  const out: Box[] = [];
  for (const b of Array.isArray(raw) ? raw.slice(0, 50) : []) {
    const [x, y, w, h] = [unit(b?.x), unit(b?.y), unit(b?.w), unit(b?.h)];
    if (x !== null && y !== null && w !== null && h !== null && w > 0 && h > 0) out.push({ x, y, w, h });
  }
  return out;
}
/** 온 곳을 주소 규칙(lib/route.ts)으로 다시 읽어, 없는 화면이나 id 없는 상세는 버린다. */
function cleanOrigin(raw: unknown): Route | null {
  const o = (raw && typeof raw === "object" ? raw : {}) as any;
  if (typeof o.view !== "string") return null;
  const q = new URLSearchParams({ view: o.view });
  if (typeof o.id === "string") q.set("id", o.id);
  return parseRoute(q.toString());
}
/** 무엇이 들어오든 적던 지출 모양으로 다듬는다. 모양이 아니면 null. */
export function normalizeUnsaved(raw: unknown): Unsaved | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as any;
  if (!r.expense || typeof r.expense !== "object" || !(ADD_STEPS as readonly string[]).includes(r.step)) return null;
  return { expense: cleanExpense(r.expense), memo: str(r.memo, 2000), step: r.step, boxes: cleanBoxes(r.boxes), hasPhoto: r.hasPhoto === true, origin: cleanOrigin(r.origin), savedAt: str(r.savedAt, 40) };
}

/**
 * 남길 만한지. 적은 것이 하나도 없으면 false다 (빈 화면을 열었다 닫은 것은 남기지 않는다).
 * 올린 사람 이름과 환급 여부처럼 화면이 미리 채우는 값은 적은 것으로 치지 않는다.
 */
export function isWorthKeeping(draft: Pick<Unsaved, "expense" | "memo" | "hasPhoto">): boolean {
  const e = draft.expense;
  if (draft.hasPhoto || draft.memo.trim()) return true;
  if (TEXT.some((f) => String(e[f] ?? "").trim() !== "")) return true;
  if (e.amount !== null && e.amount !== undefined) return true;
  if (e.paymentMethod) return true;
  return !!(e.evidence.reason ?? "").trim() || !!(e.evidence.altType ?? "").trim();
}

/**
 * 이어 쓸 때 열 단계. 에이전트 실행과 질문은 이어지지 않으므로, 적은 칸이 있으면 직접 입력(edit), 없으면 올리기(upload)다.
 * 사진만 올려 두었던 경우는 올리기 단계에서 사진이 붙은 채로 다시 시작한다.
 */
export function resumeStep(draft: Unsaved): "edit" | "upload" {
  if (draft.step === "edit") return "edit";
  return isWorthKeeping({ expense: draft.expense, memo: "", hasPhoto: false }) ? "edit" : "upload";
}

/**
 * 적던 지출을 남긴다. 남길 것이 없으면 앞서 남긴 것을 지우고 false.
 * 저장하지 못해도(저장 공간 부족, 사생활 보호 모드) false다. 화면은 그때 떠나기 전에 한 번 더 물을 수 있다.
 */
export function keepUnsaved(kv: KV, draft: Unsaved): boolean {
  const clean = normalizeUnsaved(draft);
  if (!clean || !isWorthKeeping(clean)) {
    clearUnsaved(kv);
    return false;
  }
  try {
    kv.setItem(UNSAVED_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}
/** 이 탭에 남아 있는 적던 지출. 없거나 깨졌으면 null. */
export function loadUnsaved(kv: Pick<KV, "getItem">): Unsaved | null {
  try {
    const d = normalizeUnsaved(JSON.parse(kv.getItem(UNSAVED_KEY) ?? "null"));
    return d && isWorthKeeping(d) ? d : null;
  } catch {
    return null;
  }
}
/** 적던 지출을 지운다 (확정했거나 버렸을 때). 사진은 dropUnsavedPhoto로 따로 지운다. */
export function clearUnsaved(kv: Pick<KV, "removeItem">): void {
  try {
    kv.removeItem(UNSAVED_KEY);
  } catch {
    /* 지우지 못해도 탭을 닫으면 사라진다 */
  }
}

/* ---------- 사진의 임시 자리 ---------- */
/** 이 탭의 이름표. 처음 부를 때 만들어 sessionStorage에 적어 둔다. 적지 못하는 환경에서는 부를 때마다 달라질 수 있다. */
export function tabId(kv: Pick<KV, "getItem" | "setItem">, make: () => string = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0")): string {
  try {
    const have = kv.getItem(TAB_KEY);
    if (have && /^[a-z0-9]{4,16}$/.test(have)) return have;
    const id = make();
    kv.setItem(TAB_KEY, id);
    return id;
  } catch {
    return make();
  }
}
/** 사진 보관함에서 적던 지출의 사진이 쓰는 임시 이름. 기록의 사진 이름(lib/photos.ts)과 겹치지 않는다. */
export const unsavedPhotoKey = (tab: string) => `unsaved:${tab}`;

/** 올린 사진을 임시 자리에 둔다. 탭마다 한 장이다. 두었으면 true. */
export async function keepUnsavedPhoto(bag: ImageBag, kv: Pick<KV, "getItem" | "setItem">, image: string): Promise<boolean> {
  try {
    const key = unsavedPhotoKey(tabId(kv));
    await bag.put(key, image);
    // 보관함은 적지 못해도 던지지 않는다(lib/originals.ts). 읽어 보아 확인한다.
    return (await bag.get(key)) === image;
  } catch {
    return false;
  }
}
/** 임시 자리의 사진. 없으면 null. */
export async function loadUnsavedPhoto(bag: ImageBag, kv: Pick<KV, "getItem" | "setItem">): Promise<string | null> {
  try {
    return await bag.get(unsavedPhotoKey(tabId(kv)));
  } catch {
    return null;
  }
}
/** 임시 자리의 사진을 지운다 (확정했거나 버렸을 때). */
export async function dropUnsavedPhoto(bag: ImageBag, kv: Pick<KV, "getItem" | "setItem">): Promise<void> {
  try {
    await bag.del(unsavedPhotoKey(tabId(kv)));
  } catch {
    /* 지우지 못한 사진은 이 탭이 다음 사진을 둘 때 덮인다 */
  }
}
