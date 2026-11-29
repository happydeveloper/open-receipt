import { expect } from "vitest";
import { syncNow, SyncError, type SyncApi, type SyncLocal } from "@/lib/sync-client";
import { decryptText, encryptText, newWorkspace, viewerWorkspace, writeToken, type Workspace } from "@/lib/sync-crypto";
import { mergeExpenses, type SyncDoc, type Tombstones } from "@/lib/sync-merge";
import { clearViewImages, delImage, getDoc, getImage, getView, MAX_DOC_CHARS, MemoryStore, purgeRecordImages, putDoc, putImage, putView, type SyncStore } from "@/lib/sync-store";
import { confirmExpense, newExpense } from "@/lib/status";
import type { Expense } from "@/lib/types";
import type { Adapter, PathScenario, Step } from "../helpers/machine";

const shared = { org: "다온 나눔모임", projects: ["워크숍"], funder: "", approver: "박대표" };
const record = (over: Partial<Expense> = {}): Expense =>
  confirmExpense(newExpense({ id: "r1", date: "2026-11-18", amount: 26400, item: "행사 다과", project: "워크숍", paymentMethod: "cash", evidence: { kind: "alternative", reason: "영수증 미발급" }, ...over }), "김다온");
const at = (e: Expense, t: string): Expense => ({ ...e, updatedAt: t });
const T = (n: number) => `2026-11-2${n}T00:00:00.000Z`;

/** 서버 핸들러를 직접 부르는 API (네트워크 없이 실제 서버 로직을 탄다). */
export function api(store: SyncStore | null): SyncApi {
  const out = async (r: Response) => ({ status: r.status, body: await r.json() });
  return {
    getDoc: async (id) => out(await getDoc(store, id)),
    putDoc: async (id, token, body) => out(await putDoc(store, id, token, body)),
    getImage: async (id, eid, kind) => out(await getImage(store, id, eid, kind)),
    putImage: async (id, eid, token, body, kind) => out(await putImage(store, id, eid, token, body, kind)),
    getView: async (id) => out(await getView(store, id)),
    putView: async (id, token, body) => out(await putView(store, id, token, body)),
    delImage: async (id, eid, token, kind) => out(await delImage(store, id, eid, token, kind)),
    purgeRecord: async (id, eid, token) => out(await purgeRecordImages(store, id, eid, token)),
    clearView: async (id, token) => out(await clearViewImages(store, id, token)),
  };
}
const device = (expenses: Expense[] = [], over: Partial<SyncLocal> = {}): SyncLocal => ({ expenses, tombstones: {}, shared, sharedAt: "2026-11-01T00:00:00.000Z", uploaded: [], ...over });

/* ================= 단체 공간 문서 (서버) ================= */

interface Doc { made: boolean; store: MemoryStore; ws: Workspace; token: string; last?: Response }
const docNone = async (): Promise<Doc> => { const ws = newWorkspace(); return { made: true, store: new MemoryStore(), ws, token: await writeToken(ws) }; };
const put = (base: number, data = "암호문", token?: string | null) => async (d: Doc): Promise<Doc> => ({ ...d, last: await putDoc(d.store, d.ws.id, token === undefined ? d.token : token, { baseVersion: base, data }) });
const docStored = async () => put(0, "첫 암호문")(await docNone());
const version = async (d: Doc) => (await (await getDoc(d.store, d.ws.id)).json()).version;
const status = (code: number) => (_: Doc, a: Doc) => expect(a.last!.status).toBe(code);

export const syncDocAdapter: Adapter<Doc> = {
  async stateOf(d) {
    if (!d.made) return "start";
    return (await getDoc(d.store, d.ws.id)).status === 404 ? "none" : "stored";
  },
  cases: {
    "doc-new:create": { given: async () => ({ ...(await docNone()), made: false }), when: (d) => ({ ...d, made: true }) },
    "doc-first:put": { given: docNone, when: put(0), then: async (_, a) => { expect(a.last!.status).toBe(200); expect(await version(a)).toBe(1); } },
    "doc-next:put": {
      given: docStored, when: put(1, "둘째 암호문"),
      then: async (_, a) => {
        expect(a.last!.status).toBe(200);
        const got = await (await getDoc(a.store, a.ws.id)).json();
        expect(got).toMatchObject({ version: 2, data: "둘째 암호문" });
      },
    },
  },
  ignored: [
    { state: "none", event: "put", label: "없는 버전 위에 저장 (409)", given: docNone, when: put(3), then: status(409) },
    { state: "none", event: "put_no_token", label: "쓰기 증표 없이 저장 (401)", given: docNone, when: put(0, "x", null), then: status(401) },
    { state: "none", event: "put_bad_body", label: "내용 없이 저장 (400)", given: docNone, when: put(0, ""), then: status(400) },
    { state: "none", event: "put_too_big", label: "너무 큰 문서 (413)", given: docNone, when: put(0, "x".repeat(MAX_DOC_CHARS + 1)), then: status(413) },
    {
      state: "stored", event: "put", label: "옛 버전 위에 저장 (409, 최신 내용을 돌려줌)", given: docStored, when: put(0, "늦은 암호문"),
      then: async (_, a) => { expect(a.last!.status).toBe(409); expect(await a.last!.json()).toMatchObject({ version: 1, data: "첫 암호문" }); expect(await version(a)).toBe(1); },
    },
    { state: "stored", event: "put_wrong_token", label: "다른 열쇠의 쓰기 증표 (403)", given: docStored, when: put(1, "x", "x".repeat(43)), then: async (_, a) => { expect(a.last!.status).toBe(403); expect(await version(a)).toBe(1); } },
    { state: "stored", event: "put_no_token", label: "쓰기 증표 없이 저장 (401)", given: docStored, when: put(1, "x", null), then: status(401) },
    { state: "stored", event: "put_too_big", label: "너무 큰 문서 (413)", given: docStored, when: put(1, "x".repeat(MAX_DOC_CHARS + 1)), then: status(413) },
    { state: "stored", event: "get", label: "읽기", given: docStored, when: async (d) => ({ ...d, last: await getDoc(d.store, d.ws.id) }), then: async (_, a) => expect(await a.last!.json()).toMatchObject({ version: 1, data: "첫 암호문" }) },
  ],
  extra: [
    {
      title: "같은 버전 위에 두 기기가 동시에 쓰면 한쪽만 성공한다",
      run: async () => {
        const d = await docStored();
        const res = await Promise.all([put(1, "가")(d), put(1, "나")(d)]);
        expect(res.map((r) => r.last!.status).sort()).toEqual([200, 409]);
        expect(await version(d)).toBe(2);
      },
    },
    {
      title: "오래된 버전은 세 개만 남기고 지운다",
      run: async () => {
        let d = await docNone();
        for (let v = 0; v < 8; v++) d = await put(v, `v${v + 1}`)(d);
        expect(await version(d)).toBe(8);
        expect((await d.store.list(`sync/${d.ws.id}/doc-`)).length).toBeLessThanOrEqual(3);
      },
    },
    {
      title: "잘못된 주소는 400, 저장소가 없으면 503",
      run: async () => {
        const d = await docNone();
        expect((await getDoc(d.store, "짧은주소")).status).toBe(400);
        expect((await putDoc(d.store, "../../etc/passwd", d.token, { baseVersion: 0, data: "x" })).status).toBe(400);
        expect((await getDoc(null, d.ws.id)).status).toBe(503);
        expect((await putDoc(null, d.ws.id, d.token, { baseVersion: 0, data: "x" })).status).toBe(503);
      },
    },
  ],
};

/* ================= 기기 사이의 기록 한 건 ================= */

interface Rec { made: boolean; expenses: Expense[]; tombstones: Tombstones }
const merge = (remote: Expense[], remoteTombs: Tombstones = {}) => (r: Rec): Rec => ({ made: true, ...mergeExpenses(r.expenses, remote, r.tombstones, remoteTombs) });
const alive = (): Rec => ({ made: true, expenses: [at(record(), T(1))], tombstones: {} });
const deleted = (): Rec => ({ made: true, expenses: [], tombstones: { r1: T(2) } });

export const syncRecordAdapter: Adapter<Rec> = {
  stateOf(r) {
    if (!r.made) return "start";
    const here = r.expenses.some((e) => e.id === "r1");
    // 살아 있는 기록에는 삭제 기록이 남아 있지 않아야 한다.
    if (here) expect(r.tombstones.r1).toBeUndefined();
    else expect(r.tombstones.r1).toBeTruthy();
    return here ? "alive" : "deleted";
  },
  cases: {
    "rec-new:add": { given: () => ({ made: false, expenses: [], tombstones: {} }), when: merge([at(record(), T(1))]), then: (_, a) => expect(a.expenses).toHaveLength(1) },
    "rec-delete:remote_delete": { given: alive, when: merge([], { r1: T(2) }), then: (_, a) => expect(a.tombstones).toEqual({ r1: T(2) }) },
    "rec-revive:edit_after": { given: deleted, when: merge([at(record({ item: "다시 고친 다과" }), T(3))]), then: (_, a) => { expect(a.expenses[0].item).toBe("다시 고친 다과"); expect(a.tombstones).toEqual({}); } },
  },
  ignored: [
    { state: "alive", event: "edit_after", label: "다른 기기가 더 늦게 고침 → 그쪽 내용", given: alive, when: merge([at(record({ item: "늦게 고친 다과" }), T(2))]), then: (_, a) => expect(a.expenses[0].item).toBe("늦게 고친 다과") },
    { state: "alive", event: "remote_older", label: "다른 기기의 사본이 더 오래됨 → 내 내용", given: alive, when: merge([at(record({ item: "옛 다과" }), T(0))]), then: (_, a) => expect(a.expenses[0].item).toBe("행사 다과") },
    { state: "alive", event: "remote_same_time", label: "같은 시각에 바뀜 → 내 내용", given: alive, when: merge([at(record({ item: "같은 시각" }), T(1))]), then: (_, a) => expect(a.expenses[0].item).toBe("행사 다과") },
    { state: "alive", event: "remote_delete_older", label: "수정보다 이른 삭제 → 삭제 기록을 버림", given: alive, when: merge([], { r1: T(0) }), then: (_, a) => expect(a.tombstones).toEqual({}) },
    { state: "deleted", event: "remote_delete", label: "다른 기기도 삭제 → 더 늦은 시각을 남김", given: deleted, when: merge([], { r1: T(4) }), then: (_, a) => expect(a.tombstones).toEqual({ r1: T(4) }) },
    { state: "deleted", event: "stale_copy", label: "다른 기기에 옛 사본이 남아 있음 → 되살아나지 않음", given: deleted, when: merge([at(record(), T(1))]) },
    { state: "deleted", event: "no_time", label: "시각이 없는 사본 → 되살아나지 않음", given: deleted, when: merge([record()]) },
  ],
  extra: [
    {
      title: "서로 다른 기록은 모두 남고, 합친 결과는 순서와 무관하다",
      run: () => {
        const a = [at(record({ id: "a" }), T(1)), at(record({ id: "b", item: "A의 b" }), T(3))];
        const b = [at(record({ id: "b", item: "B의 b" }), T(2)), at(record({ id: "c" }), T(1))];
        const ab = mergeExpenses(a, b, {}, { c: T(0) });
        const ba = mergeExpenses(b, a, { c: T(0) }, {});
        const byId = (l: Expense[]) => [...l].sort((x, y) => x.id.localeCompare(y.id));
        expect(byId(ab.expenses)).toEqual(byId(ba.expenses));
        expect(byId(ab.expenses).map((e) => e.item)).toEqual(["행사 다과", "A의 b", "행사 다과"]);
        // 같은 것을 다시 합쳐도 달라지지 않는다.
        expect(byId(mergeExpenses(ab.expenses, b, ab.tombstones, {}).expenses)).toEqual(byId(ab.expenses));
      },
    },
  ],
};

/* ================= 후원자용 보기 ================= */

interface View { made: boolean; store: MemoryStore; ws: Workspace; local: SyncLocal }
const viewFiles = (v: View) => v.store.list(`sync/${v.ws.id}/view-`);
const sync = (on: boolean) => async (v: View): Promise<View> => {
  const local = { ...v.local, shared: { ...v.local.shared, sponsorView: on } };
  return { ...v, made: true, local: await syncNow(v.ws, local, api(v.store), "2026-11-25T00:00:00.000Z") };
};
const space = async (): Promise<View> => sync(false)({ made: true, store: new MemoryStore(), ws: newWorkspace(), local: device([at(record(), T(1))]) });
const opened = async () => sync(true)(await space());
const closed = async () => sync(false)(await opened());
const bundleOf = async (v: View) => {
  const got = await getView(v.store, v.ws.id);
  if (got.status === 404) return null;
  return JSON.parse((await decryptText(await viewerWorkspace(v.ws), (await got.json()).data))!);
};

export const sponsorViewAdapter: Adapter<View> = {
  async stateOf(v) {
    if (!v.made) return "start";
    const b = await bundleOf(v);
    return !b ? "unpublished" : b.disabled ? "closed" : "open";
  },
  cases: {
    "view-space:create": { given: async () => ({ ...(await space()), made: false, store: new MemoryStore() }), when: sync(false) },
    "view-on:sync_on": {
      given: space, when: sync(true),
      then: async (_, a) => {
        const b = await bundleOf(a);
        expect(b.projects[0].report.total).toBe(26400);
        // 이름은 기본으로 가린다.
        expect(JSON.stringify(b)).not.toContain("김다온");
        // 구성원 열쇠로는 후원자용 자료가 열리지 않고, 후원자 열쇠로는 기록 문서가 열리지 않는다.
        const raw = (await (await getView(a.store, a.ws.id)).json()).data;
        expect(await decryptText(a.ws, raw)).toBeNull();
        const doc = (await (await getDoc(a.store, a.ws.id)).json()).data;
        expect(await decryptText(await viewerWorkspace(a.ws), doc)).toBeNull();
      },
    },
    "view-off:sync_off": { given: opened, when: sync(false), then: async (_, a) => expect(await bundleOf(a)).toMatchObject({ disabled: true, projects: [] }) },
    "view-again:sync_on": { given: closed, when: sync(true), then: async (_, a) => expect((await bundleOf(a)).projects).toHaveLength(1) },
  },
  ignored: [
    { state: "unpublished", event: "sync_off", label: "켜지 않고 동기화 → 아무것도 올리지 않음", given: space, when: sync(false), then: async (_, a) => expect(await viewFiles(a)).toEqual([]) },
    { state: "open", event: "sync_on", label: "바뀐 것 없이 다시 동기화 → 다시 올리지 않음", given: opened, when: sync(true), then: async (b, a) => expect(await viewFiles(a)).toEqual(await viewFiles(b)) },
    { state: "closed", event: "sync_off", label: "꺼 둔 채 다시 동기화 → 다시 올리지 않음", given: closed, when: sync(false), then: async (b, a) => expect(await viewFiles(a)).toEqual(await viewFiles(b)) },
  ],
  extra: [
    {
      title: "열려 있을 때 기록이 바뀌면 후원자용 자료도 새로 올라간다",
      run: async () => {
        const v = await opened();
        const next = await sync(true)({ ...v, local: { ...v.local, expenses: [...v.local.expenses, at(record({ id: "r2", amount: 1000 }), T(2))] } });
        expect((await bundleOf(next)).projects[0].report.total).toBe(27400);
      },
    },
  ],
};

/* ================= 동기화 한 번 (경로) ================= */

export const SYNC_RUN_SCENARIOS: PathScenario[] = [
  { id: "sync-run/P01", title: "새 단체 공간에 처음 올린다", path: ["run-begin:begin", "run-got:get_404", "run-done:put_200"] },
  { id: "sync-run/P02", title: "이미 있는 공간과 맞춘다", path: ["run-begin:begin", "run-got:get_200", "run-done:put_200"] },
  { id: "sync-run/P03", title: "다른 기기가 먼저 올려 한 번 다시 받는다", path: ["run-begin:begin", "run-got:get_200", "run-conflict:put_409", "run-got:get_200", "run-done:put_200"] },
  { id: "sync-run/P04", title: "충돌이 네 번 이어지면 그만둔다", path: ["run-begin:begin", ...Array(3).fill(["run-got:get_200", "run-conflict:put_409"]).flat(), "run-got:get_200", "run-put-fail:put_409"] },
  { id: "sync-run/P05", title: "초대 링크의 열쇠가 달라 열지 못한다", path: ["run-begin:begin", "run-get-fail:get_bad_key"] },
  { id: "sync-run/P06", title: "받는 중 서버 오류", path: ["run-begin:begin", "run-get-fail:get_500"] },
  { id: "sync-run/P07", title: "올리는 중 서버 오류", path: ["run-begin:begin", "run-got:get_404", "run-put-fail:put_500"] },
];

/** 시나리오의 길을 서버 응답 대본으로 바꿔 실제 syncNow를 돌리고, 부른 순서를 관측한다. */
export async function runSyncScenario(s: PathScenario): Promise<Step[]> {
  const ws = newWorkspace();
  const other = newWorkspace();
  const doc: SyncDoc = { v: 1, expenses: [at(record({ id: "remote" }), T(1))], tombstones: {}, shared, sharedAt: "" };
  const responses: Record<string, () => Promise<{ status: number; body: any }>> = {
    get_404: async () => ({ status: 404, body: { error: "아직 만들어지지 않은 단체 공간입니다." } }),
    get_200: async () => ({ status: 200, body: { version: 5, data: await encryptText(ws, JSON.stringify(doc)) } }),
    get_bad_key: async () => ({ status: 200, body: { version: 5, data: await encryptText(other, JSON.stringify(doc)) } }),
    get_500: async () => ({ status: 500, body: {} }),
    put_200: async () => ({ status: 200, body: { version: 6 } }),
    put_409: async () => ({ status: 409, body: { error: "다른 기기에서 먼저 바꿨습니다." } }),
    put_500: async () => ({ status: 500, body: {} }),
  };
  const script = s.path.map((id) => id.split(":")[1]).filter((e) => e !== "begin");
  const seen: { state: string; event: string }[] = [];
  const next = async (state: "fetching" | "saving", call: "get" | "put") => {
    const event = script.shift();
    if (!event || !event.startsWith(call)) throw new Error(`대본에 없는 호출입니다: ${call} (다음 대본: ${event})`);
    seen.push({ state, event });
    return responses[event]();
  };
  const scripted: SyncApi = {
    getDoc: () => next("fetching", "get"),
    putDoc: () => next("saving", "put"),
    getImage: async () => ({ status: 404, body: {} }),
    putImage: async () => ({ status: 200, body: {} }),
    getView: async () => ({ status: 404, body: {} }),
    putView: async () => ({ status: 200, body: {} }),
    delImage: async () => ({ status: 200, body: {} }),
    purgeRecord: async () => ({ status: 200, body: {} }),
    clearView: async () => ({ status: 200, body: {} }),
  };
  const local = device([at(record(), T(2))]);
  const before = JSON.stringify(local);
  let end: string;
  try {
    const res = await syncNow(ws, local, scripted, "2026-11-25T00:00:00.000Z");
    end = "synced";
    // 받은 기록과 내 기록이 합쳐진다.
    if (s.path.includes("run-got:get_200")) expect(res.expenses.map((e) => e.id).sort()).toEqual(["r1", "remote"]);
    else expect(res.expenses.map((e) => e.id)).toEqual(["r1"]);
  } catch (e) {
    expect(e, "실패는 사용자에게 보여 줄 수 있는 SyncError여야 한다").toBeInstanceOf(SyncError);
    expect((e as Error).message).toMatch(/[가-힣]/);
    end = "failed";
  }
  // 성공하든 실패하든 넘겨준 기기의 기록은 건드리지 않는다.
  expect(JSON.stringify(local)).toBe(before);
  expect(script, "대본이 남았습니다").toEqual([]);
  const steps: Step[] = [{ from: "start", event: "begin", to: seen[0]?.state ?? end }];
  seen.forEach((x, i) => steps.push({ from: x.state, event: x.event, to: seen[i + 1]?.state ?? end }));
  return steps;
}
