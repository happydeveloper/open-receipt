// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 적던 지출: 지출 추가 화면을 떠나도 같은 탭에서는 이어 쓸 수 있게 한 건을 보관한다.
 * 시나리오 L4(나중에 이어 씀), L6(새로 고침), L8(에이전트 실행 중에 떠남).
 */
import { describe, expect, it } from "vitest";
import { memoryBag } from "@/lib/originals";
import { newExpense } from "@/lib/status";
import type { KV } from "@/lib/storage";
import { clearUnsaved, dropUnsavedPhoto, isWorthKeeping, keepUnsaved, keepUnsavedPhoto, loadUnsaved, loadUnsavedPhoto, normalizeUnsaved, resumeStep, tabId, TAB_KEY, UNSAVED_KEY, unsavedPhotoKey, type Unsaved } from "@/lib/unsaved";

function memoryKV(): KV & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}
const PHOTO = "data:image/jpeg;base64," + "R".repeat(600);
const T = "2026-11-30T03:00:00.000Z";
const blank = (): Unsaved => ({ expense: newExpense({ id: "draft-1", submittedBy: "김총무" }), memo: "", step: "upload", boxes: [], hasPhoto: false, origin: { view: "list" }, savedAt: T });
const written = (over: Partial<Unsaved> = {}): Unsaved => ({
  ...blank(),
  expense: newExpense({ id: "draft-1", submittedBy: "김총무", date: "2026-11-18", amount: 26400, item: "행사 다과", paymentMethod: "personal", aiDrafted: ["date", "amount"], evidence: { kind: "receipt", docType: "카드영수증" } }),
  memo: "간식 샀어요", step: "edit", boxes: [{ x: 0.1, y: 0.45, w: 0.8, h: 0.06 }], hasPhoto: true, origin: { view: "detail", id: "seed-print" },
  ...over,
});

describe("남길 만한지", () => {
  it("적은 것이 하나도 없으면 남기지 않는다. 화면이 미리 채운 올린 사람 이름은 적은 것으로 치지 않는다", () => {
    expect(isWorthKeeping(blank())).toBe(false);
    expect(isWorthKeeping({ ...blank(), memo: "   " })).toBe(false);
    const boxesOnly: Unsaved = { ...blank(), boxes: [{ x: 0, y: 0, w: 1, h: 1 }] };
    expect(isWorthKeeping(boxesOnly)).toBe(false);
  });
  it("칸 하나, 메모, 사진, 대체 증빙 사유 가운데 하나라도 있으면 남긴다", () => {
    const e = blank().expense;
    expect(isWorthKeeping({ ...blank(), expense: { ...e, amount: 26400 } })).toBe(true);
    expect(isWorthKeeping({ ...blank(), expense: { ...e, item: "다과" } })).toBe(true);
    expect(isWorthKeeping({ ...blank(), expense: { ...e, paymentMethod: "cash" } })).toBe(true);
    expect(isWorthKeeping({ ...blank(), expense: { ...e, evidence: { kind: "alternative", reason: "현장 현금 결제" } } })).toBe(true);
    expect(isWorthKeeping({ ...blank(), memo: "간식" })).toBe(true);
    expect(isWorthKeeping({ ...blank(), hasPhoto: true })).toBe(true);
  });
});

describe("보관하고 이어 쓰기", () => {
  it("L4·L6 · 칸 값, 메모, 단계, 가림 상자, 온 곳이 그대로 돌아온다", () => {
    const kv = memoryKV();
    expect(loadUnsaved(kv)).toBeNull();
    expect(keepUnsaved(kv, written())).toBe(true);
    const back = loadUnsaved(kv)!;
    expect(back).toEqual(written());
    expect(back.expense).toMatchObject({ id: "draft-1", date: "2026-11-18", amount: 26400, item: "행사 다과", paymentMethod: "personal", aiDrafted: ["date", "amount"], confirmed: false });
    expect(back.origin).toEqual({ view: "detail", id: "seed-print" });
    // 탭마다 한 건: 다시 남기면 덮는다
    keepUnsaved(kv, written({ memo: "고친 메모" }));
    expect(loadUnsaved(kv)!.memo).toBe("고친 메모");
    expect([...kv.data.keys()]).toEqual([UNSAVED_KEY]);
  });
  it("확정하거나 버리면 지워진다. 남길 것이 없는 내용으로 남기면 앞서 남긴 것도 지운다", () => {
    const kv = memoryKV();
    keepUnsaved(kv, written());
    clearUnsaved(kv);
    expect(loadUnsaved(kv)).toBeNull();
    keepUnsaved(kv, written());
    expect(keepUnsaved(kv, blank())).toBe(false);
    expect(loadUnsaved(kv)).toBeNull();
  });
  it("사진, 확정, 승인, 이력은 보관하지 않는다 (기록이 아니다)", () => {
    const kv = memoryKV();
    const e = { ...written().expense, confirmed: true, approvedBy: "박대표", approvedAt: T, log: [{ at: T, by: "김총무", text: "x" }], evidence: { kind: "receipt" as const, image: PHOTO, original: true, extra: [{ id: "a", label: "거래명세서", image: PHOTO }] } };
    keepUnsaved(kv, written({ expense: e }));
    expect(kv.data.get(UNSAVED_KEY)).not.toContain("RRRRRRRR");
    const back = loadUnsaved(kv)!.expense;
    expect(back.evidence).toEqual({ kind: "receipt" });
    expect(back).toMatchObject({ confirmed: false, status: "needs_evidence" });
    expect(back.approvedBy).toBeUndefined();
    expect(back.log).toBeUndefined();
  });
  it("저장하지 못하면 false다 (저장 공간 부족)", () => {
    const full: KV = { getItem: () => null, setItem: () => { throw new Error("QuotaExceededError"); }, removeItem: () => {} };
    expect(keepUnsaved(full, written())).toBe(false);
  });
  it("깨진 값은 null로 읽고, 일부만 깨졌으면 그 칸만 버린다", () => {
    const kv = memoryKV();
    for (const bad of ["깨진 글", "null", "[]", "7", JSON.stringify({ step: "edit" }), JSON.stringify({ expense: { amount: 1 }, step: "모르는 단계" })]) {
      kv.setItem(UNSAVED_KEY, bad);
      expect(loadUnsaved(kv)).toBeNull();
    }
    const d = normalizeUnsaved({ expense: { amount: "많이", item: "다과", paymentMethod: "수표", evidence: { kind: "x", reason: 7 }, aiDrafted: "x" }, step: "mask", boxes: [{ x: 0.2, y: 0.2, w: 0.5, h: 0.1 }, { x: "a" }, { x: 0, y: 0, w: 0, h: 1 }, { x: -1, y: 2, w: 0.5, h: 0.5 }], origin: { view: "detail" }, memo: 3, hasPhoto: "yes" })!;
    expect(d.expense).toMatchObject({ amount: null, item: "다과", paymentMethod: null, aiDrafted: [], evidence: { kind: "none" } });
    expect(d.boxes).toEqual([{ x: 0.2, y: 0.2, w: 0.5, h: 0.1 }, { x: 0, y: 1, w: 0.5, h: 0.5 }]);
    expect(d).toMatchObject({ origin: null, memo: "", hasPhoto: false, step: "mask" });
    expect(normalizeUnsaved({ expense: {}, step: "edit", origin: { view: "admin" } })!.origin).toBeNull();
  });
});

describe("이어 쓸 단계", () => {
  it("L8 · 에이전트 실행이나 질문 단계에서 떠났어도 직접 입력이나 올리기로 돌아온다", () => {
    // 에이전트가 채운 칸이 있었으면 그 값이 있는 직접 입력 단계
    expect(resumeStep(written({ step: "agent" }))).toBe("edit");
    // 아직 채운 칸이 없었으면 사진이 붙은 올리기 단계
    expect(resumeStep({ ...blank(), step: "agent", hasPhoto: true, memo: "간식" })).toBe("upload");
    expect(resumeStep({ ...blank(), step: "mask", hasPhoto: true })).toBe("upload");
    expect(resumeStep({ ...blank(), step: "upload", memo: "간식" })).toBe("upload");
  });
  it("직접 입력에서 떠났으면 직접 입력으로, 대체 증빙 사유를 적다 떠났으면 그 값이 있는 직접 입력으로", () => {
    expect(resumeStep({ ...blank(), step: "edit", memo: "간식" })).toBe("edit");
    expect(resumeStep({ ...blank(), step: "alt", expense: { ...blank().expense, evidence: { kind: "alternative", reason: "분실" } } })).toBe("edit");
    expect(resumeStep(written({ step: "saved" }))).toBe("edit");
  });
});

describe("사진의 임시 자리", () => {
  it("탭마다 이름표가 하나이고, 사진은 그 이름의 임시 자리에 한 장만 둔다", async () => {
    const tab1 = memoryKV(), tab2 = memoryKV(), bag = memoryBag();
    let n = 0;
    const id = tabId(tab1, () => `tab${++n}aaa`);
    expect(id).toBe("tab1aaa");
    expect(tabId(tab1, () => `tab${++n}aaa`)).toBe("tab1aaa");
    expect(tab1.data.get(TAB_KEY)).toBe("tab1aaa");
    expect(await keepUnsavedPhoto(bag, tab1, PHOTO)).toBe(true);
    expect([...bag.data.keys()]).toEqual([unsavedPhotoKey("tab1aaa")]);
    expect(unsavedPhotoKey("tab1aaa")).toBe("unsaved:tab1aaa");
    expect(await loadUnsavedPhoto(bag, tab1)).toBe(PHOTO);
    // 다른 탭에는 보이지 않는다
    expect(await loadUnsavedPhoto(bag, tab2)).toBeNull();
    expect(tabId(tab2)).not.toBe("tab1aaa");
    // 다시 두면 덮고, 지우면 사라진다
    await keepUnsavedPhoto(bag, tab1, PHOTO + "2");
    expect(bag.data.size).toBe(1);
    await dropUnsavedPhoto(bag, tab1);
    expect(await loadUnsavedPhoto(bag, tab1)).toBeNull();
    expect(bag.data.size).toBe(0);
  });
  it("보관함이 적지 못하면 false다 (IndexedDB를 못 쓰는 환경은 조용히 넘어간다)", async () => {
    const dead = { get: async () => null, put: async () => {}, del: async () => {} };
    expect(await keepUnsavedPhoto(dead, memoryKV(), PHOTO)).toBe(false);
    expect(await loadUnsavedPhoto(dead, memoryKV())).toBeNull();
  });
});
