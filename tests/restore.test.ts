// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 복구 지점: 통째로 바꾸기 직전의 기록·설정·연결을 공간마다 하나 남기고 되돌린다.
 * 시나리오 K2(새로 시작하고 되돌림), K4(연결된 채), K8(두 번째가 첫 번째를 덮음), K-R4(남기지 못함).
 */
import { describe, expect, it } from "vitest";
import { memoryBag } from "@/lib/originals";
import { buildReport } from "@/lib/report";
import { describePoint, dropPoint, keepPoint, loadPoint, makePoint, memoryPoints, pointKey, pointPhotoKeys, RESTORE_LABEL } from "@/lib/restore";
import { demoSnackExpense, seedExpenses, DEMO_PROJECT } from "@/lib/seed";
import { DEMO_SETTINGS, EMPTY_SETTINGS, saveSettings } from "@/lib/settings";
import { scopedKV, wipeSpace } from "@/lib/spaces";
import { hydrateImages, LOCAL_IMAGE, loadExpenses, saveExpenses, type KV } from "@/lib/storage";
import { EMPTY_META, type SyncMeta } from "@/lib/sync-client";
import type { Expense } from "@/lib/types";

function memoryKV(): KV & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}
const PHOTO = "data:image/jpeg;base64," + "P".repeat(600);
const EXTRA = "data:image/jpeg;base64," + "E".repeat(600);
const T1 = "2026-11-30T01:00:00.000Z", T2 = "2026-11-30T02:00:00.000Z";
const WS = { id: "a".repeat(22), key: "k".repeat(43) };
const META: SyncMeta = { ...EMPTY_META, ws: WS, version: 7, uploaded: ["demo-snack:623"], tombstones: { gone: T1 }, sharedAt: T1, syncedAt: T1 };
/** 기록 3건, 합계 56,900원. 행사 다과에는 영수증 사진과 함께 묶은 자료가 한 장씩 있다. */
const three = (): Expense[] => [...seedExpenses(), { ...demoSnackExpense(), evidence: { kind: "receipt", image: PHOTO, extra: [{ id: "s1", label: "거래명세서", image: EXTRA }] } }];
const settings = { ...DEMO_SETTINGS, org: "새벽 공부방", sponsorEpoch: 2 };

describe("복구 지점 남기기", () => {
  it("실행 직전의 기록 건수, 합계, 설정, 단체 공간 연결을 담는다. 사진은 자리표시로 바꾼다", () => {
    const list = three();
    const p = makePoint("start-over", list, settings, META, T1);
    expect(p).toMatchObject({ at: T1, reason: "start-over", count: 3, total: 56900, settings, meta: META });
    expect(p.total).toBe(buildReport(list, DEMO_PROJECT).total);
    expect(JSON.stringify(p)).not.toContain("PPPPPPPP");
    expect(JSON.stringify(p)).not.toContain("EEEEEEEE");
    const snack = p.expenses.find((e) => e.id === "demo-snack")!;
    expect(snack.evidence.image).toBe(LOCAL_IMAGE);
    expect(snack.evidence.extra).toEqual([{ id: "s1", label: "거래명세서", image: LOCAL_IMAGE }]);
    // 받은 목록은 바꾸지 않는다
    expect(list[2].evidence.image).toBe(PHOTO);
    // 연결되어 있지 않으면 연결 자료는 없다
    expect(makePoint("demo", list, settings, { ...EMPTY_META }, T1).meta).toBeNull();
    expect(makePoint("demo", list, settings, null, T1).meta).toBeNull();
    // 환불(음수)은 합계에서 빼고, 금액이 없는 초안은 0으로 센다
    expect(makePoint("import", [{ ...list[0], amount: -5000 }, { ...list[1], amount: null }], settings, null, T1)).toMatchObject({ count: 2, total: -5000 });
  });

  it("K2 · 남긴 뒤 기록을 비워도, 복구 지점에서 건수와 합계와 상태가 실행 전과 같게 돌아온다", async () => {
    const kv = memoryKV(), bag = memoryBag(), points = memoryPoints();
    const before = three();
    saveExpenses(kv, before, bag);
    expect(await keepPoint(points, "", makePoint("start-over", before, settings, null, T1))).toBe(true);
    // 새로 시작: 기록만 비운다
    saveExpenses(kv, [], bag);
    expect(loadExpenses(kv)).toEqual([]);
    // 되돌리기: 복구 지점의 기록을 다시 저장하고 사진을 보관함에서 채운다
    const point = (await loadPoint(points, ""))!;
    const back = await hydrateImages(point.expenses, bag);
    expect(back).toHaveLength(3);
    expect(back.reduce((s, e) => s + (e.amount ?? 0), 0)).toBe(56900);
    expect(back.map((e) => [e.id, e.status])).toEqual(before.map((e) => [e.id, e.status]));
    expect(back.find((e) => e.id === "demo-snack")!.evidence).toEqual(before[2].evidence);
    // 되돌린 기록에는 시각을 새로 찍지 않는다
    expect(back.map((e) => e.updatedAt)).toEqual(before.map((e) => e.updatedAt));
    expect(point.settings).toEqual(settings);
    // 되돌린 뒤에는 복구 지점이 없다
    await dropPoint(points, "");
    expect(await loadPoint(points, "")).toBeNull();
  });

  it("K4 · 단체 공간 연결(초대 링크의 열쇠, 버전, 올린 표식, 삭제 기록)도 함께 돌아온다", async () => {
    const points = memoryPoints();
    await keepPoint(points, "", makePoint("start-over", three(), settings, META, T1));
    const point = (await loadPoint(points, ""))!;
    expect(point.meta).toEqual({ ...META, clockOffset: 0 });
    expect(describePoint(point).connected).toBe(true);
  });

  it("K8 · 공간마다 하나뿐이다. 다음 복구 지점이 앞의 것을 덮고, 다른 공간의 것은 건드리지 않는다", async () => {
    const points = memoryPoints();
    await keepPoint(points, "", makePoint("start-over", three(), settings, null, T1));
    await keepPoint(points, "abc12345", makePoint("import", three().slice(0, 2), EMPTY_SETTINGS, null, T1));
    await keepPoint(points, "", makePoint("demo", three().slice(0, 1), settings, null, T2));
    expect(points.data.size).toBe(2);
    expect(describePoint((await loadPoint(points, ""))!)).toMatchObject({ at: T2, reason: "demo", count: 1 });
    expect(describePoint((await loadPoint(points, "abc12345"))!)).toMatchObject({ reason: "import", count: 2 });
    await dropPoint(points, "");
    expect(await loadPoint(points, "")).toBeNull();
    expect(await loadPoint(points, "abc12345")).not.toBeNull();
  });

  it("K-R4 · 남기지 못하면 false를 돌려준다. 앞서 남긴 것은 그대로다", async () => {
    const points = memoryPoints();
    expect(await keepPoint(points, "", makePoint("demo", three(), settings, null, T1))).toBe(true);
    points.full = true;
    expect(await keepPoint(points, "", makePoint("start-over", [], settings, null, T2))).toBe(false);
    expect((await loadPoint(points, ""))!.reason).toBe("demo");
    // 저장소가 던지거나, 적었다고 답하고 실제로는 적지 않아도 false다
    const throwing = { get: async () => null, put: async (): Promise<boolean> => { throw new Error("QuotaExceededError"); }, del: async () => {} };
    expect(await keepPoint(throwing, "", makePoint("demo", three(), settings, null, T1))).toBe(false);
    const lying = { get: async () => null, put: async () => true, del: async () => {} };
    expect(await keepPoint(lying, "", makePoint("demo", three(), settings, null, T1))).toBe(false);
  });

  it("화면에 보일 자료: 언제, 무엇을 하기 전인지, 기록 몇 건과 합계, 연결 여부", () => {
    expect(describePoint(makePoint("import", three(), settings, META, T2))).toEqual({ at: T2, reason: "import", label: "백업 가져오기", count: 3, total: 56900, connected: true, org: "새벽 공부방" });
    expect(RESTORE_LABEL).toEqual({ "start-over": "새로 시작", demo: "데모로 바꾸기", import: "백업 가져오기" });
  });

  it("없거나 깨진 복구 지점은 null로 읽는다. 설정은 다듬어 읽고, 새 칸이 없는 설정도 읽힌다", async () => {
    const points = memoryPoints();
    expect(await loadPoint(points, "")).toBeNull();
    for (const bad of ["깨진 글", "null", "[]", JSON.stringify({ at: T1, reason: "모름", expenses: [] }), JSON.stringify({ at: T1, reason: "demo", expenses: "x" }), JSON.stringify({ at: T1, reason: "demo", expenses: [{ id: "a" }] })]) {
      points.data.set(pointKey(""), bad);
      expect(await loadPoint(points, "")).toBeNull();
    }
    const { sponsorEpoch: _e, ...old } = settings;
    points.data.set(pointKey(""), JSON.stringify({ at: T1, reason: "demo", count: 1, total: 18000, expenses: three().slice(0, 1), settings: old, meta: { ws: { id: 1 } } }));
    const p = (await loadPoint(points, ""))!;
    expect(p.settings).toEqual({ ...settings, sponsorEpoch: 0 });
    expect(p.meta).toBeNull();
  });
});

describe("복구 지점과 사진, 공간 지우기", () => {
  it("복구 지점이 가리키는 사진 이름을 알려 준다 (살아 있는 동안 보관함에서 지우지 않는다)", () => {
    const keys = pointPhotoKeys(makePoint("demo", three(), settings, null, T1));
    expect(keys).toEqual(expect.arrayContaining(["demo-snack", "demo-snack-x-s1", "seed-print", "seed-transport"]));
    expect(new Set(keys).size).toBe(keys.length);
    expect(pointPhotoKeys(null)).toEqual([]);
  });

  it("공간을 지우면 그 공간의 복구 지점과 그것만 가리키던 사진도 지워진다. 다른 공간의 것은 남는다", async () => {
    const kv = memoryKV(), bag = memoryBag(), points = memoryPoints();
    const slot = "abc12345";
    const own = scopedKV(kv, slot);
    saveSettings(own, settings);
    // 통째로 바꾼 뒤: 목록은 비었고, 사진은 복구 지점 때문에 보관함에 남아 있다
    saveExpenses(own, []);
    await bag.put(`${slot}/demo-snack`, PHOTO);
    await bag.put(`${slot}/demo-snack-x-s1`, EXTRA);
    await bag.put("demo-snack", "첫 공간 사진");
    await keepPoint(points, slot, makePoint("start-over", three(), settings, null, T1));
    await keepPoint(points, "", makePoint("demo", three(), settings, null, T1));

    await wipeSpace(kv, slot, [bag], points);
    expect(await loadPoint(points, slot)).toBeNull();
    expect((await loadPoint(points, ""))!.reason).toBe("demo");
    expect([...bag.data.keys()]).toEqual(["demo-snack"]);
    expect([...kv.data.keys()].filter((k) => k.endsWith(`@${slot}`))).toEqual([]);
    // 복구 지점 보관함을 주지 않는 예전 호출은 그대로 동작한다
    await keepPoint(points, slot, makePoint("demo", [], settings, null, T2));
    await wipeSpace(kv, slot, [bag]);
    expect(await loadPoint(points, slot)).not.toBeNull();
  });
});
