/**
 * 역할별 시나리오 (규칙 수준). 화면 없이 실제 규칙·동기화·서버 로직을 탄다.
 * 화면 흐름은 e2e/scenarios/ 에, 시나리오 설명은 docs/scenario-tests.md 에 있다.
 * 번호(U 올리는 사람, A 처리하는 사람, S 후원자)는 문서의 시나리오 번호와 같다.
 * it.fails 는 "이렇게 되어야 하는데 지금은 그렇지 않은" 발견된 문제다. 고치면 이 표시를 지운다.
 */
import { describe, expect, it } from "vitest";
import { toCsv } from "@/lib/csv";
import { applyAgentRecord, editField, lockedFields } from "@/lib/flow";
import { buildReport } from "@/lib/report";
import { demoSnackExpense, seedExpenses } from "@/lib/seed";
import type { ViewBundle } from "@/lib/sponsor-view";
import { approvalBlock, approveExpense, confirmExpense, duplicateIds, newExpense, openItems, reconfirmExpense, withStatus, type Actor } from "@/lib/status";
import { syncNow, type SyncApi, type SyncLocal } from "@/lib/sync-client";
import { decryptText, newWorkspace, viewerWorkspace, writeToken, type Workspace } from "@/lib/sync-crypto";
import { clearViewImages, delImage, getDoc, getImage, getView, MemoryStore, purgeRecordImages, putDoc, putImage, putView, type SyncStore } from "@/lib/sync-store";
import type { Expense } from "@/lib/types";

const at = (e: Expense, t: string): Expense => ({ ...e, updatedAt: t });
const PHOTO = "data:image/jpeg;base64," + "A".repeat(600);
const shared = { org: "다온 나눔모임", projects: ["겨울 캠프"], funder: "", approver: "박대표", sponsorView: true, sponsorNames: false };
const device = (expenses: Expense[] = [], over: Partial<SyncLocal> = {}): SyncLocal => ({ expenses, tombstones: {}, shared, sharedAt: "2026-11-01T00:00:00.000Z", uploaded: [], ...over });

function api(store: SyncStore): SyncApi {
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
/** 후원자가 링크로 받는 자료를 후원자 열쇠로 연다. */
async function sponsorSees(store: SyncStore, ws: Workspace): Promise<ViewBundle> {
  const viewer = await viewerWorkspace(ws);
  const got = await api(store).getView(ws.id);
  return JSON.parse((await decryptText(viewer, got.body.data))!) as ViewBundle;
}

const SUBMITTER: Actor = { name: "김다온", role: "submitter", shared: true };
const APPROVER: Actor = { name: "박대표", role: "approver", shared: true };

/** 김다온이 개인 카드로 결제해 환급받아야 하는 지출 (확정 전). */
const campSnack = (over: Partial<Expense> = {}) =>
  newExpense({
    id: "camp-snack", date: "2026-12-20", item: "캠프 간식", amount: 42000, merchant: "한빛마트", purpose: "참가자 간식 구매",
    project: "겨울 캠프", budgetCategory: "회의·행사비", paymentMethod: "personal", payer: "김다온", reimbursement: "needed",
    evidence: { kind: "receipt", image: PHOTO, original: true }, summary: "겨울 캠프 참가자 간식 구매. 김다온 개인 카드 선결제, 환급 요청.", ...over,
  });

describe("올리는 사람 (총무·재정 담당)", () => {
  it("U-01 영수증을 올려 에이전트가 채운 초안은 사람이 확정하기 전까지 승인 대기로 넘어가지 않는다", () => {
    const base = newExpense({ id: "u1", evidence: { kind: "receipt", image: PHOTO } });
    const drafted = applyAgentRecord(base, { date: "2026-12-20", amount: 42000, item: "캠프 간식", paymentMethod: "personal", project: "겨울 캠프" }, ["date", "amount", "item", "paymentMethod", "project"], "요약");
    expect(drafted.status).toBe("draft");
    expect(drafted.confirmed).toBe(false);
    expect(openItems(drafted).map((o) => o.text)).toContain("내용 확인 후 확정");
    const confirmed = confirmExpense(drafted, "김다온");
    expect(confirmed).toMatchObject({ status: "pending_approval", submittedBy: "김다온" });
  });

  it("U-02 AI가 잘못 읽은 금액을 사람이 고치면, 다시 에이전트를 돌려도 그 값은 바뀌지 않는다", () => {
    const base = newExpense({ id: "u2", evidence: { kind: "receipt", image: PHOTO } });
    const drafted = applyAgentRecord(base, { amount: 4200, item: "캠프 간식" }, ["amount", "item"]);
    const fixed = editField(drafted, "amount", 42000);
    expect(fixed.aiDrafted).not.toContain("amount");
    expect(lockedFields(fixed)).toContain("amount");
    const again = applyAgentRecord(fixed, { amount: 4200, item: "간식" }, ["amount", "item"]);
    expect(again.amount).toBe(42000);
    expect(again.item).toBe("간식"); // AI 초안으로 남아 있던 값은 바뀔 수 있다
  });

  it("U-03 필수 정보(일자·금액·항목·사업·결제 방식)가 하나라도 비면 확정을 눌러도 초안으로 남고, 무엇이 빠졌는지 알려 준다", () => {
    const e = confirmExpense(campSnack({ amount: null, paymentMethod: null }), "김다온");
    expect(e.status).toBe("draft");
    expect(openItems(e)[0].text).toBe("필수 정보 입력: 금액, 결제 방식");
    expect(confirmExpense(campSnack({ amount: 0 }), "김다온").status).toBe("draft"); // 0원은 금액으로 치지 않는다
  });

  it("U-04 영수증이 없는 지출: 사유가 없으면 증빙 보완, 사유를 적으면 승인 대기. 계좌이체면 이체확인증을 안내한다", () => {
    const noReason = confirmExpense(campSnack({ paymentMethod: "transfer", reimbursement: "not_needed", evidence: { kind: "alternative", altType: "이체확인증" } }), "김다온");
    expect(noReason.status).toBe("needs_evidence");
    expect(openItems(noReason)[0].text).toBe("이체확인증 또는 대체 증빙 첨부");
    const withReason = withStatus({ ...noReason, evidence: { ...noReason.evidence, reason: "강사 계좌로 직접 이체" } });
    expect(withReason.status).toBe("pending_approval");
  });

  it("U-05 개인 카드로 먼저 낸 지출은 결산보고서의 환급 대상에 오르고, 승인 전·후가 구분된다", () => {
    const pending = confirmExpense(campSnack(), "김다온");
    expect(openItems(pending).map((o) => o.text)).toEqual(["환급 여부와 승인자 확인"]);
    const before = buildReport([pending], "겨울 캠프");
    expect(before.reimbursements).toEqual([{ payer: "김다온", item: "캠프 간식", amount: 42000, approved: false }]);
    expect(before.reimbursementTotal).toBe(42000);
    const after = buildReport([approveExpense(pending, "박대표")], "겨울 캠프");
    expect(after.reimbursements[0].approved).toBe(true);
    expect(after.approvedTotal).toBe(42000);
    // 환급이 필요 없다고 답하면 환급 대상에서 빠진다
    expect(buildReport([confirmExpense(campSnack({ reimbursement: "not_needed" }), "김다온")], "겨울 캠프").reimbursements).toEqual([]);
  });

  it("U-06 두 사람이 같은 영수증을 각자 올리면 양쪽 기록에 중복 표시가 붙는다 (가맹점 표기가 조금 달라도)", () => {
    const mine = confirmExpense(campSnack(), "김다온");
    const theirs = confirmExpense(campSnack({ id: "camp-snack-2", merchant: "(주)한빛 마트", item: "간식" }), "이봉사");
    const other = confirmExpense(campSnack({ id: "camp-water", amount: 9000, item: "생수" }), "김다온");
    expect([...duplicateIds([mine, theirs, other])].sort()).toEqual(["camp-snack", "camp-snack-2"]);
  });

  it("U-07 승인이 끝난 기록을 올린 사람이 고치면 승인이 풀리고 이력에 남는다. CSV에는 다시 승인 대기로 나간다", () => {
    const done = approveExpense(confirmExpense(campSnack(), "김다온"), "박대표", "2026-12-21T00:00:00.000Z");
    const edited = reconfirmExpense({ ...done, amount: 45000, approvedBy: undefined, approvedAt: undefined, confirmed: false }, "김다온", done, "2026-12-22T00:00:00.000Z");
    expect(edited.status).toBe("pending_approval");
    expect(edited.log!.map((l) => l.text)).toEqual(["승인했습니다", "승인된 기록을 고쳐 승인이 풀렸습니다 (이전 승인: 박대표)"]);
    const line = toCsv([edited]).split("\r\n")[1];
    expect(line).toContain("45000");
    expect(line).toContain("승인 대기");
  });
});

describe("처리하는 사람 (대표·승인자)", () => {
  const pending = confirmExpense(campSnack(), "김다온");

  it("A-01 승인 대기 건만 승인할 수 있고, 승인하면 승인자 이름과 시각, 이력이 남는다", () => {
    expect(approvalBlock(pending, APPROVER)).toBeNull();
    const done = approveExpense(pending, "박대표", "2026-12-21T09:00:00.000Z");
    expect(done).toMatchObject({ status: "done", approvedBy: "박대표", approvedAt: "2026-12-21T09:00:00.000Z" });
    expect(done.log).toEqual([{ at: "2026-12-21T09:00:00.000Z", by: "박대표", text: "승인했습니다" }]);
    expect(approvalBlock(done, APPROVER)).toBe("승인 대기 상태가 아닙니다");
    expect(approveExpense(done, "최감사")).toBe(done); // 이미 승인된 건은 다시 승인되지 않는다
  });

  it("A-02 증빙이 빠졌거나 확정되지 않은 기록은 승인할 수 없다", () => {
    const noEvidence = confirmExpense(campSnack({ evidence: { kind: "none" } }), "김다온");
    const draft = campSnack();
    for (const e of [noEvidence, draft]) {
      expect(approvalBlock(e, APPROVER)).toBe("승인 대기 상태가 아닙니다");
      expect(approveExpense(e, "박대표").approvedBy).toBeUndefined();
    }
  });

  it("A-03 단체 공간에서는 올리는 사람 역할로는 승인할 수 없고, 승인자도 자기가 올린 지출은 승인할 수 없다", () => {
    expect(approvalBlock(pending, SUBMITTER)).toBe("승인자가 승인합니다");
    const own = confirmExpense(campSnack({ id: "own", payer: "박대표" }), "박대표");
    expect(approvalBlock(own, APPROVER)).toBe("내가 올린 지출은 다른 승인자가 승인합니다");
    expect(approvalBlock(own, { name: "최감사", role: "approver", shared: true })).toBeNull();
    // 이름 앞뒤 공백으로는 피해 가지 못한다
    expect(approvalBlock(own, { ...APPROVER, name: " 박대표 " })).toBe("내가 올린 지출은 다른 승인자가 승인합니다");
  });

  it("A-04 (확인 필요) 승인자가 기록의 오타를 고쳐 확정하면 제출자가 승인자 이름으로 바뀌어, 그 승인자는 이 건을 승인할 수 없게 된다", () => {
    // 승인자가 한 명뿐인 단체에서는 올린 사람이 다시 열어 확정해야 승인할 수 있다.
    const fixedByApprover = reconfirmExpense({ ...pending, item: "캠프 간식(참가자용)", confirmed: false }, "박대표", pending);
    expect(fixedByApprover.submittedBy).toBe("박대표");
    expect(approvalBlock(fixedByApprover, APPROVER)).toBe("내가 올린 지출은 다른 승인자가 승인합니다");
    const reconfirmedByUploader = reconfirmExpense({ ...fixedByApprover, confirmed: false }, "김다온", fixedByApprover);
    expect(approvalBlock(reconfirmedByUploader, APPROVER)).toBeNull();
  });

  it("A-05 승인자가 승인한 뒤 올린 사람이 다른 기기에서 고치면, 승인자 기기에는 승인이 풀린 기록과 이력이 온다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const a1 = await syncNow(ws, device([at(pending, "2026-12-20T10:00:00.000Z")]), api(store));
    const b1 = await syncNow(ws, device([]), api(store));
    const approved = at(approveExpense(b1.expenses[0], "박대표", "2026-12-21T09:00:00.000Z"), "2026-12-21T09:00:00.000Z");
    const b2 = await syncNow(ws, { ...b1, expenses: [approved] }, api(store));
    const a2 = await syncNow(ws, a1, api(store));
    expect(a2.expenses[0].status).toBe("done");
    // 올린 사람이 금액을 고친다
    const before = a2.expenses[0];
    const edited = at(reconfirmExpense({ ...before, amount: 45000, approvedBy: undefined, approvedAt: undefined, confirmed: false }, "김다온", before, "2026-12-22T08:00:00.000Z"), "2026-12-22T08:00:00.000Z");
    await syncNow(ws, { ...a2, expenses: [edited] }, api(store));
    const b3 = await syncNow(ws, b2, api(store));
    expect(b3.expenses[0]).toMatchObject({ amount: 45000, status: "pending_approval" });
    expect(b3.expenses[0].approvedBy).toBeUndefined();
    expect(b3.expenses[0].log!.at(-1)!.text).toContain("승인이 풀렸습니다 (이전 승인: 박대표)");
    expect(approvalBlock(b3.expenses[0], APPROVER)).toBeNull(); // 다시 승인할 수 있다
  });

  it("A-06 승인자가 승인하는 사이에 올린 사람이 같은 기록을 고쳤다면, 나중에 고친 쪽이 남아 승인되지 않은 금액이 승인된 것으로 보이지 않는다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const a1 = await syncNow(ws, device([at(pending, "2026-12-20T10:00:00.000Z")]), api(store));
    const b1 = await syncNow(ws, device([]), api(store));
    // 승인자는 42,000원을 보고 09:00에 승인, 올린 사람은 09:05에 45,000원으로 고친다 (서로 모르는 상태)
    const approved = at(approveExpense(b1.expenses[0], "박대표", "2026-12-21T09:00:00.000Z"), "2026-12-21T09:00:00.000Z");
    const edited = at(reconfirmExpense({ ...a1.expenses[0], amount: 45000, confirmed: false }, "김다온", a1.expenses[0]), "2026-12-21T09:05:00.000Z");
    await syncNow(ws, { ...b1, expenses: [approved] }, api(store));
    const a2 = await syncNow(ws, { ...a1, expenses: [edited] }, api(store));
    expect(a2.expenses[0]).toMatchObject({ amount: 45000, status: "pending_approval" });
    expect(a2.expenses[0].approvedBy).toBeUndefined();
  });

  it("A-07 마감 전 결산보고서: 승인 완료 금액, 상태별 건수, 확인할 항목이 실제 기록과 맞는다", () => {
    const done = approveExpense(pending, "박대표");
    const noEvidence = confirmExpense(campSnack({ id: "bus", item: "버스 대절", amount: 300000, paymentMethod: "transfer", reimbursement: "not_needed", payer: "단체 계좌", evidence: { kind: "none" } }), "김다온");
    const waiting = confirmExpense(campSnack({ id: "water", item: "생수", amount: 9000, paymentMethod: "org_card", reimbursement: "not_needed", payer: "단체 카드" }), "김다온");
    const r = buildReport([done, noEvidence, waiting, confirmExpense(campSnack({ id: "other", project: "봄 소풍" }), "김다온")], "겨울 캠프");
    expect(r).toMatchObject({ count: 3, total: 351000, approvedTotal: 42000 });
    expect(r.byStatus.map((s) => [s.name, s.count])).toEqual([["완료", 1], ["승인 대기", 1], ["증빙 보완", 1]]);
    expect(r.openItems.map((o) => `${o.item}: ${o.text}`).sort()).toEqual(["버스 대절: 이체확인증 또는 대체 증빙 첨부", "생수: 승인자 확인"]);
  });
});

describe("후원자 (후원자용 보기 링크를 받은 사람)", () => {
  const records = () => [
    at(approveExpense(confirmExpense(campSnack(), "김다온"), "박대표", "2026-12-21T09:00:00.000Z"), "2026-12-21T09:00:00.000Z"),
    at(confirmExpense(campSnack({ id: "bus", item: "버스 대절", amount: 300000, merchant: "새길관광", purpose: "참가자 이동", paymentMethod: "transfer", payer: "단체 계좌", reimbursement: "not_needed", evidence: { kind: "alternative", altType: "이체확인증", reason: "기사 이정훈 계좌로 직접 이체" }, summary: "버스 대절. 이정훈 기사 계좌이체." }), "김다온"), "2026-12-20T11:00:00.000Z"),
  ];

  it("S-01 후원자는 사업별 합계·항목별 집행·건별 내역·영수증 목록을 본다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    await syncNow(ws, device(records()), api(store), "2026-12-22T00:00:00.000Z");
    const b = await sponsorSees(store, ws);
    expect(b).toMatchObject({ org: "다온 나눔모임", showNames: false, publishedAt: "2026-12-22T00:00:00.000Z" });
    const p = b.projects[0];
    expect(p.report).toMatchObject({ project: "겨울 캠프", count: 2, total: 342000, approvedTotal: 42000, period: "2026-12-20" });
    expect(p.report.rows.map((r) => [r.item, r.amount, r.status, r.evidence])).toEqual([["버스 대절", 300000, "승인 대기", "대체 증빙(이체확인증)"], ["캠프 간식", 42000, "완료", "영수증 첨부"]]);
    expect(p.receipts.map((r) => [r.item, r.hasImage])).toEqual([["버스 대절", false], ["캠프 간식", true]]);
    expect(p.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it("S-02 이름 가림(기본값)에서는 사람 이름, 가맹점, 목적, 영수증 없는 사유, 올린 사람·승인한 사람이 후원자 자료에 들어가지 않는다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    await syncNow(ws, device(records()), api(store));
    const text = JSON.stringify(await sponsorSees(store, ws));
    for (const secret of ["김다온", "박대표", "이정훈", "한빛마트", "새길관광", "참가자 간식 구매", "참가자 이동", "직접 이체", "개인 카드 선결제"]) expect(text, secret).not.toContain(secret);
    expect(text).toContain("가림"); // 환급 대상의 결제자는 "가림"으로 나간다
    // 서버에 있는 것은 모두 암호문이다
    const stored = [...store.data.values()].join("\n");
    for (const secret of ["캠프 간식", "342000", "김다온", ws.key]) expect(stored).not.toContain(secret);
  });

  it("S-03 한 사업의 후원자에게 다른 사업의 지출이 섞여 보이지 않고, 사업마다 따로 합계가 나온다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const picnic = at(confirmExpense(campSnack({ id: "picnic", project: "봄 소풍", item: "도시락", amount: 80000 }), "김다온"), "2026-12-20T00:00:00.000Z");
    await syncNow(ws, device([...records(), picnic]), api(store));
    const b = await sponsorSees(store, ws);
    expect(b.projects.map((p) => [p.project, p.report.total, p.report.count])).toEqual([["겨울 캠프", 342000, 2], ["봄 소풍", 80000, 1]]);
    expect(JSON.stringify(b.projects[0])).not.toContain("도시락");
    expect(b.projects[0].fingerprint).not.toBe(b.projects[1].fingerprint);
  });

  it("S-04 단체가 기록을 지우거나 승인하면 후원자가 보는 합계와 지문이 따라 바뀐다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const a1 = await syncNow(ws, device(records()), api(store));
    const before = await sponsorSees(store, ws);
    const a2 = await syncNow(ws, { ...a1, expenses: a1.expenses.filter((e) => e.id !== "bus"), tombstones: { bus: "2026-12-23T00:00:00.000Z" } }, api(store));
    const after = await sponsorSees(store, ws);
    expect(a2.expenses).toHaveLength(1);
    expect(after.projects[0].report).toMatchObject({ count: 1, total: 42000 });
    expect(after.projects[0].receipts.map((r) => r.id)).toEqual(["camp-snack"]);
    expect(after.projects[0].fingerprint).not.toBe(before.projects[0].fingerprint);
  });

  it("S-05 후원자 열쇠로는 기록을 고치거나, 후원자용 자료를 바꿔치기하거나, 원본 영수증을 열 수 없다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    await syncNow(ws, device(records()), api(store));
    const viewer = await viewerWorkspace(ws);
    const token = await writeToken(viewer);
    const doc = await api(store).getDoc(ws.id);
    expect(await decryptText(viewer, doc.body.data)).toBeNull();
    expect((await putDoc(store, ws.id, token, { baseVersion: doc.body.version, data: "x" })).status).toBe(403);
    expect((await putView(store, ws.id, token, { data: "x" })).status).toBe(403);
    expect((await putImage(store, ws.id, "camp-snack", token, { data: "x" }, "view")).status).toBe(403);
    const img = await api(store).getImage(ws.id, "camp-snack", "img"); // 구성원용 가린 사진도 구성원 열쇠로 잠겨 있다
    expect(await decryptText(viewer, img.body.data)).toBeNull();
  });

  it("S-06 (확인 필요) 후원자에게도 아직 확정·승인되지 않은 기록과 '제출 전 확인할 항목'이 그대로 보인다", async () => {
    // lib/sponsor-view.ts 의 설명은 "내부 확인 항목은 들어가지 않는다"인데 실제로는 들어간다. 어느 쪽이 맞는지 정해야 한다.
    const store = new MemoryStore();
    const ws = newWorkspace();
    const draft = at(campSnack({ id: "draft", item: "미확정 간식", amount: 5000 }), "2026-12-20T00:00:00.000Z");
    await syncNow(ws, device([...records(), draft]), api(store));
    const p = (await sponsorSees(store, ws)).projects[0];
    expect(p.report.rows.map((r) => r.status)).toContain("초안");
    expect(p.report.total).toBe(347000); // 확정 전 5,000원이 합계에 들어간다
    expect(p.report.openItems.map((o) => o.text)).toEqual(expect.arrayContaining(["승인자 확인", "내용 확인 후 확정"]));
  });

  it.fails("S-07 [발견된 문제] 합계와 글자 수가 그대로인 수정(예: 항목 이름을 같은 길이로 바꿈)도 후원자가 보는 보고서에 반영되어야 한다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const a1 = await syncNow(ws, device(records()), api(store), "2026-12-22T00:00:00.000Z");
    const renamed = a1.expenses.map((e) => (e.id === "bus" ? at({ ...e, item: "버스 임차" }, "2026-12-23T00:00:00.000Z") : e)); // "버스 대절" → "버스 임차"
    await syncNow(ws, { ...a1, expenses: renamed }, api(store), "2026-12-23T00:01:00.000Z");
    const b = await sponsorSees(store, ws);
    expect(b.projects[0].report.rows.map((r) => r.item)).toContain("버스 임차");
  });

  it("S-08 후원자용 보기를 닫으면, 전에 받은 링크의 열쇠로 가린 영수증 사진도 더 받을 수 없다", async () => {
    const store = new MemoryStore();
    const ws = newWorkspace();
    const on = await syncNow(ws, device(records()), api(store));
    const viewer = await viewerWorkspace(ws);
    const open = await api(store).getImage(ws.id, "camp-snack", "view");
    expect(await decryptText(viewer, open.body.data)).toBe(PHOTO);
    await syncNow(ws, { ...on, shared: { ...shared, sponsorView: false }, sharedAt: "2026-12-24T00:00:00.000Z" }, api(store));
    expect((await sponsorSees(store, ws)).disabled).toBe(true);
    const closed = await api(store).getImage(ws.id, "camp-snack", "view");
    expect(closed.status).toBe(404);
  });
});
