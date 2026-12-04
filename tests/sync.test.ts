// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 단체 공간: 암호화, 기록 합치기, 메모리 저장소를 사이에 둔 두 기기 동기화,
 * 원본 영수증 공유, 후원자 열쇠의 권한 범위.
 */
import { describe, expect, it } from "vitest";
import { decryptText, encryptText, packText, unpackText, inviteCode, isLocked, newLockedWorkspace, newWorkspace, parseInvite, passwordProblem, unlockInvite, parseViewCode, viewCode, viewerWorkspace, writeToken } from "@/lib/sync-crypto";
import { memoryBag } from "@/lib/originals";
import type { ViewBundle } from "@/lib/sponsor-view";
import { IMAGE_REF, mergeExpenses, slimGuidance, stripImages, touchChanged } from "@/lib/sync-merge";
import { canOpen, EMPTY_META, loadMeta, NoSpaceError, saveMeta, syncNow, SyncError, type SyncApi, type SyncLocal } from "@/lib/sync-client";
import { clearViewImages, delImage, getDoc, getImage, getView, MemoryStore, purgeRecordImages, putDoc, putImage, putView, type SyncStore } from "@/lib/sync-store";
import { demoSnackExpense, seedExpenses } from "@/lib/seed";
import { DEMO_SETTINGS, makeBackup, nextSponsorLink, normalizeSettings, parseBackup, type Settings } from "@/lib/settings";
import { approveExpense } from "@/lib/status";
import type { Expense } from "@/lib/types";

const at = (e: Expense, t: string): Expense => ({ ...e, updatedAt: t });
const shared = { org: "다온 나눔모임", projects: ["자원봉사자 워크숍"], funder: "", approver: "박대표" };
const BIG = "data:image/jpeg;base64," + "A".repeat(600);

/** 서버 핸들러를 직접 부르는 API (네트워크 없이 실제 서버 로직을 탄다). */
function api(store: SyncStore | null): SyncApi {
  const out = async (r: Response) => ({ status: r.status, body: await r.json() });
  return {
    getDoc: async (id, since) => out(await getDoc(store, id, since)),
    putDoc: async (id, token, body) => out(await putDoc(store, id, token, body)),
    getImage: async (id, eid, kind) => out(await getImage(store, id, eid, kind)),
    putImage: async (id, eid, token, body, kind) => out(await putImage(store, id, eid, token, body, kind)),
    delImage: async (id, eid, token, kind) => out(await delImage(store, id, eid, token, kind)),
    purgeRecord: async (id, eid, token) => out(await purgeRecordImages(store, id, eid, token)),
    getView: async (id) => out(await getView(store, id)),
    clearView: async (id, token) => out(await clearViewImages(store, id, token)),
    putView: async (id, token, body) => out(await putView(store, id, token, body)),
  };
}
const device = (expenses: Expense[] = [], over: Partial<SyncLocal> = {}): SyncLocal => ({ expenses, tombstones: {}, shared, sharedAt: "2026-11-01T00:00:00.000Z", uploaded: [], ...over });

describe("단체 공간 암호화", () => {
  it("암호화한 내용은 같은 열쇠로만 열린다", async () => {
    const ws = newWorkspace();
    const secret = "김○○ 개인 카드 26,400원";
    const enc = await encryptText(ws, secret);
    expect(enc).not.toContain("26,400");
    expect(await decryptText(ws, enc)).toBe(secret);
    expect(await decryptText({ ...ws, key: newWorkspace().key }, enc)).toBeNull();
    expect(await decryptText(ws, enc.slice(0, -4) + "AAAA")).toBeNull();
    expect(await encryptText(ws, secret)).not.toBe(enc); // 매번 다른 암호문
  });
  it("초대 링크에 주소와 열쇠를 담고 되읽는다", () => {
    const ws = newWorkspace();
    expect(parseInvite("#" + inviteCode(ws))).toEqual(ws);
    expect(parseInvite("#join=short.key")).toBeNull();
    expect(parseInvite("#other")).toBeNull();
  });
});

describe("기록 합치기", () => {
  const [print, transport] = seedExpenses();
  it("같은 기록은 더 최근에 바뀐 쪽을 고른다", () => {
    const mine = at({ ...transport, amount: 13000 }, "2026-11-20T10:00:00.000Z");
    const theirs = at(transport, "2026-11-20T09:00:00.000Z");
    expect(mergeExpenses([mine], [theirs], {}, {}).expenses[0].amount).toBe(13000);
    expect(mergeExpenses([theirs], [mine], {}, {}).expenses[0].amount).toBe(13000);
  });
  it("양쪽에만 있는 기록은 모두 남긴다", () => {
    const out = mergeExpenses([at(print, "2026-11-20T00:00:00.000Z")], [at(transport, "2026-11-20T00:00:00.000Z")], {}, {});
    expect(out.expenses.map((e) => e.id).sort()).toEqual(["seed-print", "seed-transport"]);
  });
  it("삭제는 그 뒤에 바뀌지 않았을 때만 적용하고, 다시 고친 기록은 살린다", () => {
    const old = at(print, "2026-11-20T00:00:00.000Z");
    const gone = mergeExpenses([], [old], { "seed-print": "2026-11-21T00:00:00.000Z" }, {});
    expect(gone.expenses).toEqual([]);
    expect(gone.tombstones["seed-print"]).toBeTruthy();
    const edited = at(print, "2026-11-22T00:00:00.000Z");
    const kept = mergeExpenses([], [edited], { "seed-print": "2026-11-21T00:00:00.000Z" }, {});
    expect(kept.expenses).toHaveLength(1);
    expect(kept.tombstones["seed-print"]).toBeUndefined();
  });
  it("바뀐 기록에만 시각을 찍는다", () => {
    const a = at(print, "2026-11-20T00:00:00.000Z");
    const b = at(transport, "2026-11-20T00:00:00.000Z");
    const out = touchChanged([a, b], [a, { ...b, amount: 1 }, demoSnackExpense()], "2026-11-23T00:00:00.000Z");
    expect(out.map((e) => e.updatedAt)).toEqual(["2026-11-20T00:00:00.000Z", "2026-11-23T00:00:00.000Z", "2026-11-23T00:00:00.000Z"]);
  });
});

describe("두 기기 동기화", () => {
  it("총무가 올린 기록을 승인자가 받아 승인하고, 총무가 그 승인을 받는다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const snack = at({ ...demoSnackExpense(), evidence: { kind: "receipt", image: BIG } }, "2026-11-20T10:00:00.000Z");

    // 총무 기기: 단체 공간을 만들고 올린다
    const a1 = await syncNow(ws, device([snack]), api(store), "2026-11-20T10:01:00.000Z");
    expect(a1.version).toBe(1);
    expect(a1.changed).toBe(false);
    // 서버에는 암호문만 있다
    const stored = [...store.data.values()].join("\n");
    expect(stored).not.toContain("행사 다과");
    expect(stored).not.toContain("26400");
    expect(stored).not.toContain("AAAAAAAAAA");
    expect(stored).not.toContain(ws.key);

    // 승인자 기기: 빈 상태에서 참여 → 기록과 이미지를 받는다
    const b1 = await syncNow(ws, device([], { shared: { org: "", projects: [], funder: "", approver: "" }, sharedAt: "" }), api(store), "2026-11-20T11:00:00.000Z");
    expect(b1.changed).toBe(true);
    expect(b1.expenses).toHaveLength(1);
    expect(b1.expenses[0].evidence.image).toBe(BIG);
    expect(b1.missingImages).toBe(0);
    expect(b1.shared.org).toBe("다온 나눔모임");
    expect(b1.expenses[0].status).toBe("pending_approval");

    // 승인자가 승인하고 올린다
    const approved = at(approveExpense(b1.expenses[0], "박대표", "2026-11-20T11:05:00.000Z"), "2026-11-20T11:05:00.000Z");
    const b2 = await syncNow(ws, { ...b1, expenses: [approved] }, api(store), "2026-11-20T11:06:00.000Z");
    expect(b1.version).toBe(1); // 참여만 하고 바꾼 것이 없으면 문서를 다시 올리지 않는다
    expect(b2.version).toBe(2);

    // 총무 기기가 다시 동기화하면 승인이 반영된다. 이미지는 다시 올리지 않는다.
    const before = store.data.size;
    const a2 = await syncNow(ws, a1, api(store), "2026-11-20T12:00:00.000Z");
    expect(a2.changed).toBe(true);
    expect(a2.expenses[0]).toMatchObject({ status: "done", approvedBy: "박대표" });
    expect(a2.expenses[0].evidence.image).toBe(BIG);
    expect(store.data.size).toBe(before);
  });

  it("한쪽에서 지운 기록은 다른 기기에서도 사라진다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const [print, transport] = seedExpenses().map((e) => at(e, "2026-11-20T00:00:00.000Z"));
    const a = await syncNow(ws, device([print, transport]), api(store));
    const b = await syncNow(ws, device([]), api(store));
    expect(b.expenses).toHaveLength(2);
    const b2 = await syncNow(ws, { ...b, expenses: [print], tombstones: { "seed-transport": "2026-11-21T00:00:00.000Z" } }, api(store));
    expect(b2.expenses.map((e) => e.id)).toEqual(["seed-print"]);
    const a2 = await syncNow(ws, a, api(store));
    expect(a2.expenses.map((e) => e.id)).toEqual(["seed-print"]);
  });

  it("다른 기기가 먼저 올렸으면 다시 받아 합친 뒤 올린다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const [print, transport] = seedExpenses().map((e) => at(e, "2026-11-20T00:00:00.000Z"));
    await syncNow(ws, device([print]), api(store));
    // 받은 직후 다른 기기가 끼어드는 상황
    const real = api(store);
    let raced = false;
    const racy: SyncApi = { ...real, putDoc: async (id, token, body) => {
      if (!raced) { raced = true; await syncNow(ws, device([print, transport]), real); }
      return real.putDoc(id, token, body);
    } };
    const out = await syncNow(ws, device([print, at(demoSnackExpense(), "2026-11-22T00:00:00.000Z")]), racy);
    expect(out.expenses.map((e) => e.id).sort()).toEqual(["demo-snack", "seed-print", "seed-transport"]);
  });

  it("열쇠가 다르면 읽지도 쓰지도 못한다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    await syncNow(ws, device(seedExpenses()), api(store));
    const wrong = { id: ws.id, key: newWorkspace().key };
    await expect(syncNow(wrong, device([]), api(store))).rejects.toThrow(SyncError);
    const r = await putDoc(store, ws.id, await writeToken(wrong), { baseVersion: 1, data: "x" });
    expect(r.status).toBe(403);
    expect((await putImage(store, ws.id, "e1", await writeToken(wrong), { data: "x" })).status).toBe(403);
    expect((await putDoc(store, ws.id, null, { baseVersion: 1, data: "x" })).status).toBe(401);
  });

  it("문서는 덮어쓰지 않고 버전마다 새로 쓰며, 같은 버전을 동시에 쓰면 한쪽만 성공한다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const token = await writeToken(ws);
    const [a, b] = await Promise.all([putDoc(store, ws.id, token, { baseVersion: 0, data: "A" }), putDoc(store, ws.id, token, { baseVersion: 0, data: "B" })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    for (let v = 1; v <= 5; v++) expect((await putDoc(store, ws.id, token, { baseVersion: v, data: `v${v + 1}` })).status).toBe(200);
    const got = await (await getDoc(store, ws.id)).json();
    expect(got).toMatchObject({ version: 6, data: "v6" });
    // 오래된 버전은 정리한다
    const docs = (await store.list(`sync/${ws.id}/doc-`)).sort();
    expect(docs.length).toBeLessThanOrEqual(4);
    expect(docs.at(-1)).toContain("doc-00000006.json");
    // 예전 버전 위에 쓰려 하면 최신 내용을 돌려준다
    const stale = await putDoc(store, ws.id, token, { baseVersion: 2, data: "old" });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ version: 6, data: "v6" });
  });

  it("서버 검증: 잘못된 주소, 너무 큰 문서, 저장소 미연결", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const token = await writeToken(ws);
    expect((await getDoc(store, "../etc")).status).toBe(400);
    expect((await getDoc(store, ws.id)).status).toBe(404);
    expect((await putDoc(store, ws.id, token, { baseVersion: 0, data: "x".repeat(3_000_001) })).status).toBe(413);
    expect((await putDoc(store, ws.id, token, { data: "x" })).status).toBe(400);
    expect((await getImage(store, ws.id, "a/b")).status).toBe(400);
    expect((await getDoc(null, ws.id)).status).toBe(503);
    await expect(syncNow(ws, device([]), api(null))).rejects.toThrow("연결되지 않았습니다");
  });

  it("문서에는 이미지 대신 자리표시만 들어간다", () => {
    const e = { ...demoSnackExpense(), evidence: { kind: "receipt" as const, image: BIG } };
    expect(stripImages([e])[0].evidence.image).toBe(IMAGE_REF);
    expect(stripImages(seedExpenses())[0].evidence.image).not.toBe(IMAGE_REF); // 시드의 작은 자리표시 이미지는 그대로
  });
});

describe("저장소 호출 줄이기", () => {
  /** 저장소를 감싸 어떤 일을 몇 번 시켰는지 센다. 목록 조회와 쓰기는 저장소가 엄격히 세는 일이다. */
  function counting(store: MemoryStore) {
    const n = { get: 0, put: 0, list: 0, del: 0 };
    const wrapped: SyncStore = {
      get: (k) => { n.get++; return store.get(k); },
      put: (k, v) => { n.put++; return store.put(k, v); },
      putNew: (k, v) => { n.put++; return store.putNew(k, v); },
      list: (p) => { n.list++; return store.list(p); },
      del: (k) => { n.del++; return store.del(k); },
    };
    return { n, wrapped, reset: () => { n.get = n.put = n.list = n.del = 0; } };
  }
  const snack = () => at({ ...demoSnackExpense(), evidence: { kind: "receipt" as const, image: BIG } }, "2026-11-20T10:00:00.000Z");

  it("바뀐 것이 없으면 다시 동기화해도 쓰지 않고 목록도 조회하지 않는다", async () => {
    const c = counting(new MemoryStore());
    const ws = newWorkspace();
    const a1 = await syncNow(ws, device([snack()]), api(c.wrapped), "2026-11-20T10:01:00.000Z");
    c.reset();
    const a2 = await syncNow(ws, a1, api(c.wrapped), "2026-11-20T10:02:00.000Z");
    expect(a2.version).toBe(a1.version);
    expect(a2.changed).toBe(false);
    expect(c.n).toEqual({ get: 2, put: 0, list: 0, del: 0 }); // 다음 버전이 있는지, 내가 아는 버전이 그대로인지
  });

  it("사진을 올릴 때 목록을 조회하지 않고, 기록 하나를 고치면 쓰기는 문서 한 번뿐이다", async () => {
    const c = counting(new MemoryStore());
    const ws = newWorkspace();
    const a1 = await syncNow(ws, device([snack()]), api(c.wrapped), "2026-11-20T10:01:00.000Z");
    // 처음 만들 때: 문서, 쓰기 증표 파일, 사진 한 장
    expect(c.n.put).toBe(3);
    c.reset();
    const edited = at({ ...a1.expenses[0], purpose: "고친 목적" }, "2026-11-20T10:05:00.000Z");
    const a2 = await syncNow(ws, { ...a1, expenses: [edited] }, api(c.wrapped), "2026-11-20T10:06:00.000Z");
    expect(a2.version).toBe(a1.version + 1);
    expect(c.n.put).toBe(1);
    expect(c.n.list).toBe(0);
  });

  it("다른 기기가 바꿨으면 목록 없이 다음 버전을 받아 온다. 많이 뒤처졌으면 목록으로 찾는다", async () => {
    const c = counting(new MemoryStore());
    const ws = newWorkspace();
    const a1 = await syncNow(ws, device([snack()]), api(c.wrapped), "2026-11-20T10:01:00.000Z");
    let b = await syncNow(ws, device([]), api(c.wrapped), "2026-11-20T10:02:00.000Z");
    b = await syncNow(ws, { ...b, expenses: [at({ ...b.expenses[0], amount: 1 }, "2026-11-20T10:03:00.000Z")] }, api(c.wrapped), "2026-11-20T10:03:00.000Z");
    c.reset();
    const a2 = await syncNow(ws, a1, api(c.wrapped), "2026-11-20T10:04:00.000Z");
    expect(a2.expenses[0].amount).toBe(1);
    expect(c.n.list).toBe(0);
    // 승인자 기기가 여덟 번 더 바꾼다 → 총무 기기가 아는 버전은 이미 지워졌다
    for (let i = 2; i < 10; i++) b = await syncNow(ws, { ...b, expenses: [at({ ...b.expenses[0], amount: i }, `2026-11-20T11:0${i}:00.000Z`)] }, api(c.wrapped), `2026-11-20T11:0${i}:00.000Z`);
    c.reset();
    const a3 = await syncNow(ws, a2, api(c.wrapped), "2026-11-20T12:00:00.000Z");
    expect(a3.expenses[0].amount).toBe(9);
    expect(a3.version).toBe(b.version);
    expect(c.n.list).toBe(1);
  });

  it("쓰기 증표 파일이 없는 예전 공간도 그대로 쓸 수 있고, 한 번 읽으면 파일이 만들어진다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const a1 = await syncNow(ws, device([snack()]), api(store), "2026-11-20T10:01:00.000Z");
    store.data.delete(`sync/${ws.id}/auth.json`); // 예전에 만든 공간처럼
    const a2 = await syncNow(ws, { ...a1, expenses: [at({ ...a1.expenses[0], amount: 5 }, "2026-11-20T10:05:00.000Z")] }, api(store), "2026-11-20T10:06:00.000Z");
    expect(a2.version).toBe(2);
    expect(store.data.has(`sync/${ws.id}/auth.json`)).toBe(true);
    // 열쇠가 다른 사람은 여전히 쓰지 못한다
    await expect(syncNow({ ...ws, key: newWorkspace().key }, device([snack()]), api(store))).rejects.toThrow();
  });
});

describe("더 많은 기록 담기", () => {
  const guided = (i: number): Expense => at({
    ...demoSnackExpense(), id: `e_${i}`, item: `행사 다과 ${i}`,
    guidance: { query: "", searchedAt: "2026-11-20T10:00:00.000Z", checklist: [{ text: "개인 카드 선결제는 환급 이체 확인증을 함께 보관하세요.", sourceUrl: "https://example.go.kr/guide/1" }],
      sources: Array.from({ length: 8 }, (_, k) => ({ title: `지원사업 회계 처리 안내 ${k}`, url: `https://example.go.kr/guide/${k}`, hostname: "example.go.kr", date: "2026-04-15", description: "보조금 집행 시 증빙서류는 지출결의서, 영수증, 참석자 명단을 갖추어야 한다. ".repeat(3) })) },
  }, "2026-11-20T10:00:00.000Z");

  it("압축한 글은 되돌리면 그대로이고, 압축하지 않은 예전 글도 읽는다", async () => {
    const text = JSON.stringify(Array.from({ length: 30 }, (_, i) => guided(i)));
    const packed = await packText(text);
    expect(packed.startsWith("z1:")).toBe(true);
    expect(packed.length).toBeLessThan(text.length / 4);
    expect(await unpackText(packed)).toBe(text);
    expect(await unpackText(text)).toBe(text);
  });

  it("문서에는 실제로 연결된 검색 결과만 싣고 긴 설명은 뺀다. 기기의 기록은 그대로다", () => {
    const e = guided(1);
    const [slim] = slimGuidance([e]);
    expect(slim.guidance!.sources).toEqual([{ title: "지원사업 회계 처리 안내 1", url: "https://example.go.kr/guide/1", hostname: "example.go.kr", date: "2026-04-15", description: "" }]);
    expect(slim.guidance!.checklist).toEqual(e.guidance!.checklist);
    expect(e.guidance!.sources).toHaveLength(8);
    const plain = at(demoSnackExpense(), "2026-11-20T10:00:00.000Z");
    expect(slimGuidance([plain])[0]).toBe(plain);
  });

  it("기록 200건이 서버 한도의 일부만 채우고, 다른 기기가 그대로 받는다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const many = Array.from({ length: 200 }, (_, i) => guided(i));
    const a = await syncNow(ws, device(many), api(store), "2026-11-21T00:00:00.000Z");
    expect(a.docUsage).toBeGreaterThan(0);
    expect(a.docUsage).toBeLessThan(0.1);
    const b = await syncNow(ws, device([]), api(store), "2026-11-21T00:01:00.000Z");
    expect(b.expenses).toHaveLength(200);
    expect(b.expenses.find((e) => e.id === "e_7")!.guidance!.checklist).toHaveLength(1);
    expect(b.docUsage).toBe(0); // 받기만 했으니 올리지 않았다
  });

  it("압축하기 전에 만든 단체 공간의 문서도 읽는다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const old = { v: 1, expenses: [at(demoSnackExpense(), "2026-11-20T10:00:00.000Z")], tombstones: {}, shared, sharedAt: "2026-11-01T00:00:00.000Z" };
    await putDoc(store, ws.id, await writeToken(ws), { baseVersion: 0, data: await encryptText(ws, JSON.stringify(old)) });
    const b = await syncNow(ws, device([]), api(store), "2026-11-21T00:01:00.000Z");
    expect(b.expenses.map((e) => e.id)).toEqual(["demo-snack"]);
  });
});

describe("원본 영수증과 후원자용 보기", () => {
  const ORIGINAL = "data:image/jpeg;base64," + "O".repeat(900);
  const withOriginal = () => at({ ...demoSnackExpense(), evidence: { kind: "receipt" as const, image: BIG, original: true } }, "2026-11-20T10:00:00.000Z");
  const sponsorOn = { ...shared, sponsorView: true, sponsorNames: false };

  it("원본은 구성원끼리만 암호화해 주고받는다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const bagA = memoryBag();
    await bagA.put("demo-snack", ORIGINAL);
    await syncNow(ws, device([withOriginal()]), api(store), undefined, bagA);
    // 승인자 기기: 원본을 받아 자기 보관함에 넣는다
    const bagB = memoryBag();
    const b = await syncNow(ws, device([]), api(store), undefined, bagB);
    expect(b.expenses[0].evidence.original).toBe(true);
    expect(await bagB.get("demo-snack")).toBe(ORIGINAL);
    expect([...store.data.values()].join("")).not.toContain("OOOOOOOO");
    // 다시 동기화해도 원본을 또 올리지 않는다
    const puts: string[] = [];
    const counting: SyncApi = { ...api(store), putImage: async (id, eid, token, body, kind) => { puts.push(kind ?? "img"); return api(store).putImage(id, eid, token, body, kind); } };
    await syncNow(ws, b, counting, undefined, bagB);
    expect(puts).toEqual([]);
  });

  it("후원자 열쇠로는 후원자용 자료만 열 수 있고, 원본·기록·쓰기에는 접근하지 못한다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const bag = memoryBag();
    await bag.put("demo-snack", ORIGINAL);
    await syncNow(ws, device([withOriginal(), ...seedExpenses().map((e) => at(e, "2026-11-20T00:00:00.000Z"))], { shared: sponsorOn }), api(store), "2026-11-21T00:00:00.000Z", bag);

    const viewer = await viewerWorkspace(ws);
    expect(viewer.id).toBe(ws.id);
    expect(viewer.key).not.toBe(ws.key);
    expect(parseViewCode("#" + viewCode(viewer))).toEqual(viewer);
    expect(parseInvite("#" + viewCode(viewer))).toBeNull(); // 후원자 링크로는 구성원으로 참여할 수 없다

    // 후원자용 자료: 보고서와 영수증 목록, 이름은 가림
    const got = await api(store).getView(ws.id);
    const bundle = JSON.parse((await decryptText(viewer, got.body.data))!) as ViewBundle;
    expect(bundle.org).toBe("다온 나눔모임");
    expect(bundle.projects).toHaveLength(1);
    expect(bundle.projects[0].report.total).toBe(56900);
    expect(bundle.projects[0].receipts.map((r) => r.item).sort()).toEqual(["교통비", "인쇄물", "행사 다과"]);
    expect(bundle.projects[0].receipts.find((r) => r.id === "demo-snack")!.hasImage).toBe(true);
    expect(JSON.stringify(bundle)).not.toContain("김○○");
    expect(JSON.stringify(bundle)).not.toContain("OOOO");

    // 가린 사진은 후원자 열쇠로 열리고, 원본과 구성원용 자료는 열리지 않는다
    const vimg = await api(store).getImage(ws.id, "demo-snack", "view");
    expect(await decryptText(viewer, vimg.body.data)).toBe(BIG);
    const orig = await api(store).getImage(ws.id, "demo-snack", "orig");
    expect(await decryptText(viewer, orig.body.data)).toBeNull();
    expect(await decryptText(ws, orig.body.data)).toBe(ORIGINAL);
    const doc = await api(store).getDoc(ws.id);
    expect(await decryptText(viewer, doc.body.data)).toBeNull();

    // 후원자는 쓸 수 없다
    const fake = await writeToken(viewer);
    expect((await putDoc(store, ws.id, fake, { baseVersion: doc.body.version, data: "x" })).status).toBe(403);
    expect((await putView(store, ws.id, fake, { data: "x" })).status).toBe(403);
    expect((await putImage(store, ws.id, "demo-snack", fake, { data: "x" }, "view")).status).toBe(403);
  });

  it("후원자용 보기를 끄면 닫힘 표시로 바뀌고, 켜지 않았으면 아무것도 올리지 않는다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const off = await syncNow(ws, device([withOriginal()]), api(store));
    expect((await api(store).getView(ws.id)).status).toBe(404);
    const on = await syncNow(ws, { ...off, shared: sponsorOn, sharedAt: "2026-11-22T00:00:00.000Z" }, api(store));
    const viewer = await viewerWorkspace(ws);
    const open = JSON.parse((await decryptText(viewer, (await api(store).getView(ws.id)).body.data))!) as ViewBundle;
    expect(open.disabled).toBeUndefined();
    await syncNow(ws, { ...on, shared: { ...sponsorOn, sponsorView: false }, sharedAt: "2026-11-23T00:00:00.000Z" }, api(store));
    const closed = JSON.parse((await decryptText(viewer, (await api(store).getView(ws.id)).body.data))!) as ViewBundle;
    expect(closed).toMatchObject({ disabled: true, projects: [] });
  });

  it("이름 표시를 켜면 후원자용 자료에도 이름이 들어간다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    await syncNow(ws, device([withOriginal()], { shared: { ...sponsorOn, sponsorNames: true } }), api(store));
    const bundle = JSON.parse((await decryptText(await viewerWorkspace(ws), (await api(store).getView(ws.id)).body.data))!) as ViewBundle;
    expect(bundle.showNames).toBe(true);
    expect(JSON.stringify(bundle)).toContain("김○○");
  });
});

describe("암호로 잠근 단체 공간", () => {
  const snack = () => at({ ...demoSnackExpense(), evidence: { kind: "receipt" as const, image: BIG } }, "2026-11-20T10:00:00.000Z");
  it("초대 링크에는 열쇠가 없고, 링크와 암호가 둘 다 있어야 같은 열쇠가 나온다", async () => {
    const ws = await newLockedWorkspace("다온모임2026");
    const code = inviteCode(ws);
    expect(code.startsWith("join=p.")).toBe(true);
    expect(code).not.toContain(ws.key);
    const invite = parseInvite("#" + code)!;
    expect(invite).toEqual({ id: ws.id, key: "", link: ws.link });
    expect(isLocked(invite)).toBe(true);
    expect((await unlockInvite(invite, "다온모임2026")).key).toBe(ws.key);
    expect((await unlockInvite(invite, " 다온모임2026 ")).key).toBe(ws.key); // 앞뒤 빈칸은 봐준다
    expect((await unlockInvite(invite, "다온모임2025")).key).not.toBe(ws.key);
    // 암호 없는 공간의 링크는 예전 그대로다
    const open = newWorkspace();
    expect(isLocked(open)).toBe(false);
    expect(parseInvite("#" + inviteCode(open))).toEqual(open);
  });

  it("암호가 맞아야 열리고, 틀린 암호로는 읽지도 쓰지도 못한다", async () => {
    const store = new MemoryStore();
    const ws = await newLockedWorkspace("다온모임2026");
    await syncNow(ws, device([snack()]), api(store), "2026-11-20T10:01:00.000Z");
    const invite = parseInvite("#" + inviteCode(ws))!;
    const right = await unlockInvite(invite, "다온모임2026");
    const wrong = await unlockInvite(invite, "틀린암호123");
    expect(await canOpen(right, api(store))).toBe("open");
    expect(await canOpen(wrong, api(store))).toBe("wrong");
    expect(await canOpen(await newLockedWorkspace("아무암호12"), api(store))).toBe("none");
    expect(await canOpen(right, api(null))).toBe("error");
    // 맞는 암호: 기록을 받는다
    const joined = await syncNow(right, device(), api(store), "2026-11-20T10:02:00.000Z");
    expect(joined.expenses.map((e) => e.id)).toEqual([snack().id]);
    // 틀린 암호: 풀지 못하고, 서버에도 쓰지 못한다
    await expect(syncNow(wrong, device([snack()]), api(store))).rejects.toThrow(SyncError);
    const res = await api(store).putDoc(ws.id, await writeToken(wrong), { data: "x", baseVersion: joined.version });
    expect(res.status).toBe(403);
    // 서버에 남은 것 어디에도 암호나 열쇠가 없다
    const all = [...store.data.entries()].flat().join("\n");
    expect(all).not.toContain("다온모임2026");
    expect(all).not.toContain(ws.key);
  });

  it("쉬운 암호는 받지 않는다", () => {
    expect(passwordProblem("12345")).toContain("6자 이상");
    expect(passwordProblem("111111")).toContain("너무 쉬운");
    expect(passwordProblem("123456")).toContain("너무 쉬운");
    expect(passwordProblem("다온모임2026")).toBe("");
  });

  it("잠근 공간의 링크 값은 기기에 저장했다가 다시 읽어도 남는다", async () => {
    const ws = await newLockedWorkspace("다온모임2026");
    const kv = new Map<string, string>();
    saveMeta({ setItem: (k, v) => void kv.set(k, v) }, { ...EMPTY_META, ws });
    expect(loadMeta({ getItem: (k) => kv.get(k) ?? null }).ws).toEqual(ws);
  });
});

describe("후원자 링크 차수 (링크 새로 만들기)", () => {
  const snack = () => at({ ...demoSnackExpense(), evidence: { kind: "receipt" as const, image: BIG } }, "2026-11-20T10:00:00.000Z");
  const sponsorOn = { ...shared, sponsorView: true, sponsorNames: false };
  const T = (d: number) => `2026-11-2${d}T00:00:00.000Z`;
  /** 초대 링크로 막 참여한 기기: 함께 쓰는 설정이 비어 있어 서버의 것을 받는다 */
  const JOINING = { shared: { org: "", projects: [], funder: "", approver: "" }, sharedAt: "" };
  /** 부른 횟수를 세는 API */
  function counting(store: SyncStore) {
    const calls = { clearView: 0, putView: 0, getView: 0, viewImages: 0 };
    const base = api(store);
    const wrapped: SyncApi = {
      ...base,
      clearView: async (id, token) => { calls.clearView++; return base.clearView(id, token); },
      putView: async (id, token, body) => { calls.putView++; return base.putView(id, token, body); },
      getView: async (id) => { calls.getView++; return base.getView(id); },
      putImage: async (id, eid, token, body, kind) => { if (kind === "view") calls.viewImages++; return base.putImage(id, eid, token, body, kind); },
    };
    return { api: wrapped, calls };
  }
  const opens = async (store: SyncStore, viewer: { id: string; key: string }) => {
    const view = await api(store).getView(viewer.id);
    const photo = await api(store).getImage(viewer.id, "demo-snack", "view");
    return {
      bundle: view.status === 200 ? await decryptText(viewer, view.body.data) : null,
      photo: photo.status === 200 ? await decryptText(viewer, photo.body.data) : null,
    };
  };

  it("차수 0의 열쇠는 지금 열쇠와 같고, 차수가 오르면 다른 열쇠가 나온다. 링크의 형식은 같다", async () => {
    const ws = newWorkspace();
    const v0 = await viewerWorkspace(ws);
    expect(await viewerWorkspace(ws, 0)).toEqual(v0);
    const v1 = await viewerWorkspace(ws, 1), v2 = await viewerWorkspace(ws, 2);
    expect(new Set([v0.key, v1.key, v2.key, ws.key]).size).toBe(4);
    expect(await viewerWorkspace(ws, 1)).toEqual(v1);
    for (const v of [v0, v1, v2]) {
      expect(v.id).toBe(ws.id);
      expect(parseViewCode("#" + viewCode(v))).toEqual(v);
      expect(parseInvite("#" + viewCode(v))).toBeNull();
    }
    // 쓸 수 없는 차수는 0으로 본다
    expect(await viewerWorkspace(ws, -3)).toEqual(v0);
    expect(await viewerWorkspace(ws, Number.NaN)).toEqual(v0);
  });

  it("기기 설정: 차수가 없는 예전 설정은 0으로 읽고, 링크 새로 만들기는 1씩 올린다", () => {
    const { sponsorEpoch: _e, ...old } = DEMO_SETTINGS;
    expect(normalizeSettings(old).sponsorEpoch).toBe(0);
    expect(normalizeSettings({ ...old, sponsorEpoch: "많이" }).sponsorEpoch).toBe(0);
    expect(normalizeSettings({ ...old, sponsorEpoch: -2 }).sponsorEpoch).toBe(0);
    expect(normalizeSettings({ ...old, sponsorEpoch: 2.9 }).sponsorEpoch).toBe(2);
    const once = nextSponsorLink(normalizeSettings(old));
    expect(once.sponsorEpoch).toBe(1);
    expect(nextSponsorLink(once)).toEqual({ ...once, sponsorEpoch: 2 });
    // 백업 파일에 차수가 없어도 읽힌다
    expect(parseBackup(makeBackup(old as Settings, []))!.settings.sponsorEpoch).toBe(0);
  });

  it("차수가 없는 설정(예전 공간)의 링크는 그대로 열리고, 설정에 차수가 생기지 않는다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const c = counting(store);
    const a = await syncNow(ws, device([snack()], { shared: sponsorOn }), c.api, T(1));
    expect("sponsorEpoch" in a.shared).toBe(false);
    expect(a.uploaded.some((u) => u.startsWith("view-epoch-"))).toBe(false);
    const got = await opens(store, await viewerWorkspace(ws));
    expect((JSON.parse(got.bundle!) as ViewBundle).projects).toHaveLength(1);
    expect(got.photo).toBe(BIG);
    // 차수 0에서는 서버의 보고서를 다시 읽어 보지 않는다
    await syncNow(ws, a, c.api, T(2));
    expect(c.calls).toEqual({ clearView: 0, putView: 1, getView: 0, viewImages: 1 });
  });

  it("차수를 올리면 서버의 후원자용 사진을 지우고 새 열쇠로 다시 올린다. 예전 열쇠로는 자료도 사진도 풀리지 않는다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const a0 = await syncNow(ws, device([snack()], { shared: sponsorOn }), api(store), T(1));
    const oldLink = await viewerWorkspace(ws);
    expect((await opens(store, oldLink)).photo).toBe(BIG);

    // "링크 새로 만들기": 함께 쓰는 설정의 차수를 올리고 동기화한다
    const c = counting(store);
    const a1 = await syncNow(ws, { ...a0, shared: { ...sponsorOn, sponsorEpoch: 1 }, sharedAt: T(2) }, c.api, T(2));
    expect(a1.shared.sponsorEpoch).toBe(1);
    expect(c.calls).toMatchObject({ clearView: 1, putView: 1, viewImages: 1 });
    expect(await opens(store, oldLink)).toEqual({ bundle: null, photo: null });
    const newLink = await viewerWorkspace(ws, 1);
    const got = await opens(store, newLink);
    expect((JSON.parse(got.bundle!) as ViewBundle).projects[0].receipts[0].hasImage).toBe(true);
    expect(got.photo).toBe(BIG);
    // 구성원 열쇠와 쓰기 권한은 그대로다
    expect(await decryptText(ws, (await api(store).getDoc(ws.id)).body.data)).not.toBeNull();

    // 다시 동기화해도 지우거나 올리지 않는다
    const a2 = await syncNow(ws, a1, c.api, T(3));
    expect(c.calls).toMatchObject({ clearView: 1, putView: 1, viewImages: 1 });
    expect(a2.changed).toBe(false);

    // 닫았다 다시 열어도 차수는 그대로여서 예전 링크는 되살아나지 않는다
    const closed = await syncNow(ws, { ...a2, shared: { ...a2.shared, sponsorView: false }, sharedAt: T(4) }, api(store), T(4));
    expect((JSON.parse((await opens(store, newLink)).bundle!) as ViewBundle).disabled).toBe(true);
    await syncNow(ws, { ...closed, shared: { ...closed.shared, sponsorView: true }, sharedAt: T(5) }, api(store), T(5));
    expect(await opens(store, oldLink)).toEqual({ bundle: null, photo: null });
    expect((await opens(store, newLink)).photo).toBe(BIG);
  });

  it("차수는 두 기기 가운데 큰 쪽이 남는다. 차수를 모르는 채 다른 설정을 더 나중에 바꾼 기기가 되돌리지 못한다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const a0 = await syncNow(ws, device([snack()], { shared: sponsorOn }), api(store), T(1));
    const b0 = await syncNow(ws, device([], JOINING), api(store), T(1));
    const a1 = await syncNow(ws, { ...a0, shared: { ...sponsorOn, sponsorEpoch: 2 }, sharedAt: T(2) }, api(store), T(2));
    expect(a1.shared.sponsorEpoch).toBe(2);
    // 기기 2는 차수가 오른 것을 받지 못한 채 지원기관을 더 나중에 고쳤다
    const b1 = await syncNow(ws, { ...b0, shared: { ...b0.shared, funder: "가상재단" }, sharedAt: T(3) }, api(store), T(3));
    expect(b1.shared).toMatchObject({ funder: "가상재단", sponsorEpoch: 2 });
    const a2 = await syncNow(ws, a1, api(store), T(4));
    expect(a2.shared).toMatchObject({ funder: "가상재단", sponsorEpoch: 2 });
    expect((await opens(store, await viewerWorkspace(ws, 2))).photo).toBe(BIG);
    expect(await opens(store, await viewerWorkspace(ws))).toEqual({ bundle: null, photo: null });
  });

  it("다른 기기가 올린 차수를 받은 기기는 서버를 다시 지우지 않고, 자기가 올렸던 사진을 새 열쇠로 덮어쓴다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const a0 = await syncNow(ws, device([snack()], { shared: sponsorOn }), api(store), T(1));
    const b0 = await syncNow(ws, device([], JOINING), api(store), T(1)); // 기기 2도 후원자용 사진을 올렸다는 표식을 갖는다
    expect(b0.uploaded.some((u) => u.startsWith("v:demo-snack:"))).toBe(true);
    await syncNow(ws, { ...a0, shared: { ...sponsorOn, sponsorEpoch: 1 }, sharedAt: T(2) }, api(store), T(2));
    const c = counting(store);
    const b1 = await syncNow(ws, b0, c.api, T(3));
    expect(b1.shared.sponsorEpoch).toBe(1);
    expect(c.calls.clearView).toBe(0);
    expect(c.calls.viewImages).toBe(1);
    expect(b1.uploaded).toContain("view-epoch-1");
    expect(b1.uploaded.filter((u) => u.startsWith("v:"))).toEqual([`v:demo-snack:${BIG.length}.1`]);
    expect((await opens(store, await viewerWorkspace(ws, 1))).photo).toBe(BIG);
    expect(await opens(store, await viewerWorkspace(ws))).toEqual({ bundle: null, photo: null });
  });

  it("서버가 사진 지우기를 받지 않아도 보고서와 사진은 새 열쇠로 덮이고, 다음 동기화 때 다시 지운다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const a0 = await syncNow(ws, device([snack()], { shared: sponsorOn }), api(store), T(1));
    const failing: SyncApi = { ...api(store), clearView: async () => ({ status: 500, body: {} }) };
    const a1 = await syncNow(ws, { ...a0, shared: { ...sponsorOn, sponsorEpoch: 1 }, sharedAt: T(2) }, failing, T(2));
    expect(await opens(store, await viewerWorkspace(ws))).toEqual({ bundle: null, photo: null });
    expect((await opens(store, await viewerWorkspace(ws, 1))).photo).toBe(BIG);
    expect(a1.uploaded).not.toContain("view-epoch-1");
    const c = counting(store);
    const a2 = await syncNow(ws, a1, c.api, T(3));
    expect(a2.uploaded).toContain("view-epoch-1");
    expect(c.calls).toMatchObject({ clearView: 1, viewImages: 1 });
    expect((await opens(store, await viewerWorkspace(ws, 1))).photo).toBe(BIG);
    await syncNow(ws, a2, c.api, T(4));
    expect(c.calls).toMatchObject({ clearView: 1, viewImages: 1 });
  });

  it("차수를 모르는 예전 버전의 기기가 처음 열쇠로 보고서를 다시 올려도, 새 기기가 다음 동기화에서 새 열쇠로 다시 덮는다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const a0 = await syncNow(ws, device([snack()], { shared: sponsorOn }), api(store), T(1));
    const a1 = await syncNow(ws, { ...a0, shared: { ...sponsorOn, sponsorEpoch: 1 }, sharedAt: T(2) }, api(store), T(2));
    // 예전 기기가 하는 일: 차수 0의 열쇠로 보고서를 올린다
    const oldLink = await viewerWorkspace(ws);
    await api(store).putView(ws.id, await writeToken(ws), { data: await encryptText(oldLink, JSON.stringify({ v: 1, org: "예전 기기", publishedAt: T(3), showNames: false, projects: [] })) });
    expect((await opens(store, oldLink)).bundle).toContain("예전 기기");
    const c = counting(store);
    await syncNow(ws, a1, c.api, T(4));
    expect(c.calls).toMatchObject({ getView: 1, putView: 1, clearView: 0 });
    expect((await opens(store, oldLink)).bundle).toBeNull();
    expect((await opens(store, await viewerWorkspace(ws, 1))).bundle).toContain("다온 나눔모임");
  });
});

describe("초대 링크 미리 확인 (암호 없는 공간)", () => {
  const snack = () => at({ ...demoSnackExpense(), evidence: { kind: "receipt" as const, image: BIG } }, "2026-11-20T10:00:00.000Z");
  const blank = { org: "", projects: [], funder: "", approver: "" };

  it("암호 없는 초대 링크도 참여하기 전에 열리는지 알 수 있다: 열림, 열쇠가 다름, 없는 공간, 연결하지 못함", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    await syncNow(ws, device([snack()]), api(store), "2026-11-20T10:01:00.000Z");
    const invite = parseInvite("#" + inviteCode(ws))!;
    expect(isLocked(invite)).toBe(false);
    expect(await canOpen(invite, api(store))).toBe("open");
    // 주소는 같고 열쇠가 다른 링크 (잘못 옮겨 적은 링크)
    expect(await canOpen({ id: ws.id, key: newWorkspace().key }, api(store))).toBe("wrong");
    // 서버에 문서가 없는 주소
    expect(await canOpen(newWorkspace(), api(store))).toBe("none");
    // 저장소에 닿지 못하거나 네트워크가 끊김
    expect(await canOpen(invite, api(null))).toBe("error");
    const offline: SyncApi = { ...api(store), getDoc: async () => { throw new SyncError("네트워크에 연결하지 못했습니다."); } };
    expect(await canOpen(invite, offline)).toBe("error");
    // 확인만으로는 서버에 아무것도 쓰지 않는다
    const before = store.data.size;
    await canOpen(newWorkspace(), api(store));
    expect(store.data.size).toBe(before);
  });

  it("E18 · 참여하는 기기의 첫 동기화는 없는 공간을 새로 만들지 않는다", async () => {
    const store = new MemoryStore();
    const ghost = newWorkspace(); // 만든 사람이 한 번도 동기화하지 못한 공간의 초대 링크
    const join = syncNow(ghost, device([snack()], { shared: blank, sharedAt: "" }), api(store), "2026-11-20T11:00:00.000Z", undefined, { mustExist: true });
    await expect(join).rejects.toThrow(NoSpaceError);
    await expect(join).rejects.toThrow(SyncError);
    expect((await api(store).getDoc(ghost.id)).status).toBe(404);
    expect(store.data.size).toBe(0);
  });

  it("있는 공간에는 그대로 참여하고, 만드는 쪽(기본값)은 지금처럼 첫 동기화가 공간을 만든다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const made = await syncNow(ws, device([snack()]), api(store), "2026-11-20T10:01:00.000Z");
    expect(made.version).toBe(1);
    const joined = await syncNow(ws, device([], { shared: blank, sharedAt: "" }), api(store), "2026-11-20T11:00:00.000Z", undefined, { mustExist: true });
    expect(joined.expenses.map((e) => e.id)).toEqual(["demo-snack"]);
    expect(joined.shared.org).toBe("다온 나눔모임");
    // 그 뒤의 동기화(서버가 그대로라는 답)에도 쓸 수 있다
    expect((await syncNow(ws, joined, api(store), "2026-11-20T11:01:00.000Z", undefined, { mustExist: true })).changed).toBe(false);
  });
});
