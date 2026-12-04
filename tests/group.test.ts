// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 같은 거래의 서류 묶기: 제안 검증, 합치기 규칙, 묶음 에이전트(가짜 Liner 응답)와 AG-UI 왕복.
 */
import { describe, expect, it, vi } from "vitest";
import { HttpAgent } from "@ag-ui/client";
import { EventSchemas } from "@ag-ui/core/schemas";
import { runExpenseAgent, runGroupAgent } from "@/lib/agent";
import { handleGroupRun } from "@/lib/agui-server";
import { amountMismatch, canUnmerge, cleanProposals, groupable, mergeGroup, pickMain, stillValid, toGroupDocs, unmergeGroup, type GroupDoc } from "@/lib/group";
import { recordDigest } from "@/lib/ledger";
import { MODEL_URL, type LinerDeps } from "@/lib/liner";
import { photosOf } from "@/lib/photos";
import { buildReport } from "@/lib/report";
import { approveExpense, confirmExpense, detachEvidence, newExpense } from "@/lib/status";
import { mergeExpenses, touchChanged } from "@/lib/sync-merge";
import type { Expense } from "@/lib/types";

const img = (c: string) => "data:image/jpeg;base64," + c.repeat(600);
const PROJECT = "자원봉사자 워크숍";
/** 같은 거래의 서류 세 장(카드영수증, 거래명세서, 주문 화면)과 다른 거래 한 장. */
function papers(): Expense[] {
  const base = { project: PROJECT, paymentMethod: "org_card" as const, submittedBy: "김총무" };
  return [
    newExpense({ ...base, id: "card", date: "2026-11-19", amount: 26400, merchant: "가상페이", item: "", aiDrafted: ["date", "amount", "merchant"], evidence: { kind: "receipt", image: img("C"), original: true, docType: "카드영수증" } }),
    newExpense({ ...base, id: "stmt", date: "2026-11-18", amount: 26400, merchant: "가상몰(주)", item: "행사 다과", budgetCategory: "회의·행사비", aiDrafted: ["item", "budgetCategory"], evidence: { kind: "receipt", image: img("S"), docType: "거래명세서" } }),
    newExpense({ ...base, id: "shot", date: "2026-11-18", amount: 26400, merchant: "가상몰", item: "과자 모둠 세트 외", purpose: "워크숍 다과 구매", evidence: { kind: "receipt", image: img("W"), original: true, docType: "주문내역", extra: [{ id: "p2", label: "기타", image: img("X") }] } }),
    newExpense({ ...base, id: "other", date: "2026-11-18", amount: 18000, merchant: "가상인쇄", item: "현수막", evidence: { kind: "receipt", image: img("O"), docType: "간이영수증" } }),
  ];
}
const docs = () => toGroupDocs(papers());

const jsonRes = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
let n = 0;
const turn = (...calls: [string, object][]) => () =>
  jsonRes({ choices: [{ message: { role: "assistant", content: null, tool_calls: calls.map(([name, args]) => ({ id: `call_g${++n}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) } }] });
function fake(turns: (() => Response)[]) {
  const calls: any[] = [];
  let i = 0;
  const deps: LinerDeps = {
    apiKey: "test-key", model: "liner-gpt-router", sleep: vi.fn(async () => {}), timeoutMs: 30_000,
    fetch: (async (url: any, init: any) => { calls.push({ url: String(url), body: JSON.parse(init.body) }); const t = turns[i++]; if (!t) throw new Error("모델 호출이 예상보다 많습니다"); return t(); }) as typeof fetch,
  };
  return { deps, calls };
}

describe("묶음 제안 검증", () => {
  it("합칠 수 있는 기록만 서류 목록에 든다: 승인 전이고, 사진이 이 기기에 있다", () => {
    const [card] = papers();
    expect(groupable(card)).toBe(true);
    expect(groupable(approveExpense(confirmExpense({ ...card, item: "다과" }, "김총무"), "박대표"))).toBe(false);
    expect(groupable({ ...card, evidence: { kind: "receipt", image: "sync:image" } })).toBe(false);
    expect(groupable(newExpense({ id: "x", evidence: { kind: "alternative", altType: "사유서", reason: "분실" } }))).toBe(false);
    expect(docs().find((d) => d.id === "shot")).toMatchObject({ docType: "주문내역", photos: 2, payment: "조직카드" });
  });
  it("없는 서류, 한 장짜리, 다른 묶음에 이미 든 서류는 버린다", () => {
    const out = cleanProposals(
      [
        { ids: ["card", "stmt", "ghost"], mainId: "ghost", reason: "금액이 같고 하루 차이입니다." },
        { ids: ["stmt", "other"], reason: "겹침" }, // stmt는 이미 들어갔다 → 한 장만 남아 버려진다
        { ids: ["shot"], reason: "한 장" },
        "엉뚱한 값",
      ],
      docs(),
    );
    expect(out).toHaveLength(1);
    expect(out[0].ids).toEqual(["card", "stmt"]);
    expect(out[0].mainId).toBe("card"); // 없는 대표는 결제를 증명하는 서류로 바꾼다
    expect(out[0].mismatch).toBe("");
    expect(cleanProposals(undefined, docs())).toEqual([]);
  });
  it("금액이 다르면 코드가 직접 적고, 판정하는 말은 고쳐 쓴다", () => {
    const d: GroupDoc[] = docs().map((x) => (x.id === "stmt" ? { ...x, amount: 29400 } : x));
    expect(amountMismatch(d.filter((x) => x.id !== "other"))).toBe("금액이 서로 다릅니다: 26,400원, 29,400원");
    const [g] = cleanProposals([{ ids: ["card", "stmt"], reason: "이 지출은 규정 위반입니다", mismatch: "배송비 3,000원으로 보입니다" }], d);
    expect(g.mismatch).toBe("금액이 서로 다릅니다: 26,400원, 29,400원 · 배송비 3,000원으로 보입니다");
    expect(g.reason).not.toContain("위반");
  });
  it("대표는 카드영수증 > 간이영수증 > 종류 모름 > 이체확인증 > 거래명세서 > 주문내역 순으로 고른다", () => {
    const d = docs();
    expect(pickMain(d.filter((x) => ["stmt", "shot"].includes(x.id)))).toBe("stmt");
    expect(pickMain(d)).toBe("card");
  });
  it("제안을 받은 뒤 기록이 지워졌으면 그 제안은 더 쓰지 않는다", () => {
    const [g] = cleanProposals([{ ids: ["card", "stmt", "shot"], reason: "같은 거래" }], docs());
    expect(stillValid([g], docs())).toEqual([g]);
    expect(stillValid([g], docs().filter((d) => d.id !== "shot"))).toEqual([]);
    expect(stillValid("x", docs())).toEqual([]);
  });
});

describe("한 건으로 합치기", () => {
  it("세 건이 한 건이 되고, 금액은 더하지 않으며, 사진 네 장이 모두 남는다", () => {
    const list = papers();
    const [card, stmt, shot, other] = list;
    expect(buildReport(list, PROJECT)).toMatchObject({ count: 4, total: 26400 * 3 + 18000 });
    let k = 0;
    const { merged, removed, moves } = mergeGroup(card, [stmt, shot], "김총무", () => `a${++k}`, "2026-11-25T00:00:00.000Z");
    const after = [merged, other];
    expect(buildReport(after, PROJECT)).toMatchObject({ count: 2, total: 26400 + 18000 });
    expect(removed).toEqual(["stmt", "shot"]);
    expect(photosOf(merged).map((p) => [p.key, p.label])).toEqual([["card", "카드영수증"], ["card-x-a1", "거래명세서"], ["card-x-a2", "주문내역"], ["card-x-a3", "기타"]]);
    expect(photosOf(merged).map((p) => p.image)).toEqual([img("C"), img("S"), img("W"), img("X")]);
    // 원본이 있던 사진만 새 이름으로 옮긴다
    expect(moves).toEqual([{ from: "shot", to: "card-x-a2" }]);
    expect(merged.log!.at(-1)!.text).toContain("서류 3건을 한 건으로 합쳤습니다");
  });
  it("남는 기록의 빈 칸만 다른 서류의 값으로 채운다. 이미 있는 값은 바꾸지 않는다", () => {
    const [card, stmt, shot] = papers();
    const { merged } = mergeGroup(card, [stmt, shot], "김총무");
    expect(merged).toMatchObject({ date: "2026-11-19", merchant: "가상페이", amount: 26400, item: "행사 다과", budgetCategory: "회의·행사비", purpose: "워크숍 다과 구매" });
    // AI가 읽은 값은 옮겨 와도 AI 초안 표시가 남고, 사람이 넣은 값에는 붙지 않는다
    expect(merged.aiDrafted).toEqual(expect.arrayContaining(["item", "budgetCategory", "date"]));
    expect(merged.aiDrafted).not.toContain("purpose");
    expect(merged.confirmed).toBe(false);
  });
});

describe("합치기 되돌리기", () => {
  const T1 = "2026-11-25T00:00:00.000Z", T2 = "2026-11-26T00:00:00.000Z", T3 = "2026-11-27T00:00:00.000Z";
  const merge = () => {
    const list = papers();
    const [card, stmt, shot, other] = list;
    let k = 0;
    return { list, other, ...mergeGroup(card, [stmt, shot], "김총무", () => `a${++k}`, T1) };
  };

  it("합칠 때 사라지는 기록들의 사본을 남는 기록에 싣는다. 사진은 싣지 않고 어느 자료가 어느 사진이었는지만 적는다", () => {
    const { merged } = merge();
    expect(canUnmerge(merged)).toBe(true);
    expect(merged.mergedFrom!.at).toBe(T1);
    expect(merged.mergedFrom!.records.map((r) => r.id)).toEqual(["stmt", "shot"]);
    expect(merged.mergedFrom!.photos).toEqual([{ id: "a1", from: "stmt" }, { id: "a2", from: "shot" }, { id: "a3", from: "shot-x-p2" }]);
    const text = JSON.stringify(merged.mergedFrom);
    for (const c of ["S", "W", "X"]) expect(text).not.toContain(c.repeat(50));
    // 사본의 내용은 그대로다
    expect(merged.mergedFrom!.records[0]).toMatchObject({ date: "2026-11-18", amount: 26400, merchant: "가상몰(주)", item: "행사 다과" });
    expect(merged.mergedFrom!.records[1].evidence.extra).toEqual([{ id: "p2", label: "기타" }]);
  });

  it("D11 · 되돌리면 원래 건수와 합계로 돌아가고, 붙였던 사진이 각 기록으로 돌아간다", () => {
    const { list, other, merged } = merge();
    const [, stmt, shot] = list;
    expect(buildReport([merged, other], PROJECT)).toMatchObject({ count: 2, total: 26400 + 18000 });
    const { main, restored, moves } = unmergeGroup(merged, "김총무", T2);
    expect(buildReport([main, ...restored, other], PROJECT)).toMatchObject({ count: 4, total: 26400 * 3 + 18000 });
    // 되살린 기록: 원래 날짜·금액·가맹점과 자기 사진
    expect(restored.map((r) => r.id)).toEqual(["stmt", "shot"]);
    expect(restored[0]).toEqual({ ...stmt, updatedAt: T2 });
    expect(restored[1]).toEqual({ ...shot, updatedAt: T2 });
    expect(photosOf(restored[0]).map((p) => p.image)).toEqual([img("S")]);
    expect(photosOf(restored[1]).map((p) => [p.key, p.image])).toEqual([["shot", img("W")], ["shot-x-p2", img("X")]]);
    // 남은 기록: 사진 한 장, 함께 묶은 자료가 비어 있고, 더는 되돌릴 수 없다
    expect(photosOf(main).map((p) => p.key)).toEqual(["card"]);
    expect(main.evidence.extra).toBeUndefined();
    expect(main.mergedFrom).toBeUndefined();
    expect(canUnmerge(main)).toBe(false);
    expect(main.log!.at(-1)).toMatchObject({ at: T2, by: "김총무" });
    expect(main.log!.at(-1)!.text).toContain("합치기를 되돌렸습니다");
    // 원본 사진은 합칠 때 옮긴 자리에서 원래 자리로 되돌린다
    expect(moves).toEqual([{ from: "card-x-a2", to: "shot" }]);
    // 되살린 기록에는 새 시각이 찍혀 있다 (삭제 기록을 이긴다)
    expect(restored.every((r) => r.updatedAt === T2)).toBe(true);
  });

  it("합치며 채운 빈 칸과 그 뒤에 사람이 고친 값은 되돌려도 남는다. 합치기 전에 붙어 있던 자료도 그대로다", () => {
    const [card, stmt, shot] = papers();
    const mine = { ...card, evidence: { ...card.evidence, extra: [{ id: "own", label: "카드전표", image: img("K") }] } };
    const { merged } = mergeGroup(mine, [stmt, shot], "김총무");
    const edited = { ...merged, purpose: "합친 뒤에 고친 목적" };
    const { main } = unmergeGroup(edited, "김총무", T2);
    expect(main).toMatchObject({ item: "행사 다과", budgetCategory: "회의·행사비", purpose: "합친 뒤에 고친 목적", amount: 26400 });
    expect(main.evidence.extra).toEqual([{ id: "own", label: "카드전표", image: img("K") }]);
  });

  it("D13 · 승인되면 되돌릴 수 없다. 사본이 지워지고, 사본이 없는 예전 기록도 같다", () => {
    const { merged } = merge();
    const approved = approveExpense(confirmExpense(merged, "김총무"), "박대표", T2);
    expect(approved.approvedBy).toBe("박대표");
    expect("mergedFrom" in approved).toBe(false);
    expect(canUnmerge(approved)).toBe(false);
    // 승인된 채 사본이 남아 있는 기록(다른 기기에서 온 것)도 되돌리지 않는다
    const stuck = { ...approved, mergedFrom: merged.mergedFrom };
    expect(canUnmerge(stuck)).toBe(false);
    expect(unmergeGroup(stuck, "김총무", T3)).toEqual({ main: stuck, restored: [], moves: [] });
    // 사본이 없는 기록
    const [card] = papers();
    expect(canUnmerge(card)).toBe(false);
    expect(unmergeGroup(card, "김총무", T3)).toEqual({ main: card, restored: [], moves: [] });
    // 확정만으로는 굳지 않는다
    expect(canUnmerge(confirmExpense(merged, "김총무"))).toBe(true);
  });

  it("사본은 서명할 내용에 들어가지 않는다", async () => {
    const { merged } = merge();
    const { mergedFrom: _m, ...plain } = merged;
    expect(await recordDigest(merged)).toBe(await recordDigest(plain));
  });

  it("합친 뒤에 뗀 자료는 돌아오지 않는다. 그 기록은 사진 자리가 빈 채로 되살아난다", () => {
    const { merged } = merge();
    const detached = detachEvidence(merged, "a1", "김총무", T2);
    const { main, restored, moves } = unmergeGroup(detached, "김총무", T3);
    expect(restored.map((r) => [r.id, photosOf(r).length, r.status])).toEqual([["stmt", 0, "needs_evidence"], ["shot", 2, "draft"]]);
    expect(main.evidence.extra).toBeUndefined();
    expect(moves).toEqual([{ from: "card-x-a2", to: "shot" }]);
  });

  it("되돌릴 수 있는 것은 마지막 합치기 한 번이다. 합쳐진 기록을 다시 다른 기록에 합쳤으면 되살린 기록에서 또 되돌릴 수 있다", () => {
    const [card, stmt, shot] = papers();
    let k = 0;
    const id = () => `b${++k}`;
    const first = mergeGroup(card, [stmt], "김총무", id, T1).merged;
    const second = mergeGroup(first, [shot], "김총무", id, T2).merged;
    expect(second.mergedFrom!.records.map((r) => r.id)).toEqual(["shot"]);
    const back = unmergeGroup(second, "김총무", T3);
    expect(back.restored.map((r) => r.id)).toEqual(["shot"]);
    // 첫 합치기로 붙은 거래명세서는 남는다
    expect(photosOf(back.main).map((p) => p.label)).toEqual(["카드영수증", "거래명세서"]);
    // 합쳐진 기록(first)이 다른 기록의 자료로 들어갔다가 되살아나면, 그 기록의 합치기는 아직 되돌릴 수 있다
    const nested = mergeGroup(shot, [first], "김총무", id, T2).merged;
    const out = unmergeGroup(nested, "김총무", T3).restored[0];
    expect(out.id).toBe("card");
    expect(canUnmerge(out)).toBe(true);
    expect(unmergeGroup(out, "김총무", T3).restored.map((r) => [r.id, photosOf(r).length])).toEqual([["stmt", 1]]);
  });

  it("단체 공간: 합친 것을 받은 기기가, 되돌린 것을 받으면 다시 원래 건수가 된다 (되살린 기록이 삭제 기록에 눌리지 않는다)", () => {
    const start = papers().map((e) => ({ ...e, updatedAt: "2026-11-24T00:00:00.000Z" }));
    const [card, stmt, shot, other] = start;
    let k = 0;
    // 기기 1이 합친다: 사라진 두 건은 삭제 기록으로 남는다
    const m = mergeGroup(card, [stmt, shot], "김총무", () => `a${++k}`, T1);
    const a1 = touchChanged(start, [m.merged, other], T1);
    const tombs = { stmt: T1, shot: T1 };
    const b1 = mergeExpenses(start, a1, {}, tombs);
    expect(b1.expenses.map((e) => e.id).sort()).toEqual(["card", "other"]);
    expect(photosOf(b1.expenses.find((e) => e.id === "card")!)).toHaveLength(4);
    // 기기 1이 되돌린다
    const u = unmergeGroup(a1[0], "김총무", T2);
    const a2 = touchChanged(a1, [u.main, ...u.restored, other], T2);
    for (const [mine, theirs, mt, tt] of [[b1.expenses, a2, b1.tombstones, tombs], [a2, b1.expenses, tombs, b1.tombstones]] as const) {
      const b2 = mergeExpenses(mine, theirs, mt, tt);
      expect(b2.expenses.map((e) => e.id).sort()).toEqual(["card", "other", "shot", "stmt"]);
      expect(b2.tombstones).toEqual({});
      const main = b2.expenses.find((e) => e.id === "card")!;
      expect(photosOf(main).map((p) => p.key)).toEqual(["card"]);
      expect(canUnmerge(main)).toBe(false);
      expect(buildReport(b2.expenses, PROJECT)).toMatchObject({ count: 4, total: 26400 * 3 + 18000 });
    }
  });

  it("D-R3 · 한 기기가 되돌리는 사이 다른 기기가 합쳐진 기록을 승인했으면, 되돌린 구성이 남고 승인은 풀린다", () => {
    const start = papers().map((e) => ({ ...e, updatedAt: "2026-11-24T00:00:00.000Z" }));
    const [card, stmt, shot, other] = start;
    const m = mergeGroup({ ...card, item: "다과" }, [stmt, shot], "김총무", undefined, T1);
    const pending = touchChanged(start, [confirmExpense(m.merged, "김총무"), other], T1);
    const approved = touchChanged(pending, [approveExpense(pending[0], "박대표", T2), other], T2);
    const u = unmergeGroup(pending[0], "김총무", T3);
    const undone = touchChanged(pending, [u.main, ...u.restored, other], T3);
    for (const [mine, theirs] of [[approved, undone], [undone, approved]]) {
      const out = mergeExpenses(mine, theirs, {}, { stmt: T1, shot: T1 });
      expect(out.expenses.map((e) => e.id).sort()).toEqual(["card", "other", "shot", "stmt"]);
      const main = out.expenses.find((e) => e.id === "card")!;
      expect(main.approvedBy).toBeUndefined();
      expect(photosOf(main)).toHaveLength(1);
      expect(canUnmerge(main)).toBe(false);
    }
  });
});

describe("묶음 에이전트", () => {
  it("서류 목록을 보고 묶음을 제안한다. 사진은 보내지 않고, 기록을 바꾸는 도구가 없다", async () => {
    const f = fake([
      turn(["list_documents", {}]),
      turn(["propose_group", { ids: ["card", "stmt", "shot"], mainId: "card", reason: "세 서류의 금액이 26,400원으로 같고 날짜가 하루 차이입니다.", mismatch: "" }]),
      turn(["propose_group", { ids: ["shot", "other"], reason: "같은 날" }]), // shot은 이미 묶였다 → 거절
      turn(["finish", { note: "묶음 1개를 찾았습니다." }]),
    ]);
    const steps: string[] = [];
    const out = await runGroupAgent({ documents: docs() }, f.deps, { onStep: (s) => void steps.push(s.label) });
    expect(out.groups).toHaveLength(1);
    expect(out.groups[0]).toMatchObject({ ids: ["card", "stmt", "shot"], mainId: "card" });
    expect(out.note).toBe("묶음 1개를 찾았습니다.");
    expect(steps).toEqual(["서류 4장을 훑었습니다", "서류 3장을 한 거래로 제안했습니다", "묶음 1개를 찾았습니다"]);
    // 모델에 간 것: Model API, 도구 세 개, 사진 없음
    expect(f.calls.every((c) => c.url === MODEL_URL)).toBe(true);
    expect(f.calls[0].body.tools.map((t: any) => t.function.name)).toEqual(["list_documents", "propose_group", "finish"]);
    expect(JSON.stringify(f.calls.map((c) => c.body))).not.toContain("data:image");
    // 거절된 제안에는 이유를 돌려준다
    const rejected = f.calls[3].body.messages.findLast((m: any) => m.role === "tool");
    expect(rejected.content).toContain("받을 수 없는 묶음");
  });
  it("서류가 한 장뿐이면 모델을 부르지 않는다", async () => {
    const f = fake([]);
    expect(await runGroupAgent({ documents: docs().slice(0, 1) }, f.deps)).toEqual({ groups: [], note: "견줄 서류가 두 장보다 적습니다." });
    expect(f.calls).toHaveLength(0);
  });
  it("AG-UI 왕복: 공식 클라이언트로 부르면 상태에 묶음이 실려 오고, 모든 이벤트가 규격에 맞다", async () => {
    const f = fake([turn(["list_documents", {}], ["propose_group", { ids: ["card", "stmt"], reason: "금액과 가맹점이 맞습니다." }]), turn(["finish", {}])]);
    const events: any[] = [];
    const agent = new HttpAgent({ url: "http://test.local/api/agent/group", threadId: "t-group", initialState: { documents: docs() } });
    agent.fetch = (async (url: any, init: any) => handleGroupRun(new Request(String(url), { method: "POST", headers: init.headers, body: init.body }), f.deps)) as any;
    agent.addMessage({ id: "u1", role: "user", content: "같은 거래를 찾아 주세요." } as any);
    await agent.runAgent({ tools: [] }, { onEvent: ({ event }) => void events.push(event) });
    for (const e of events) expect(EventSchemas.safeParse(e).success, e.type).toBe(true);
    expect(events[0].type).toBe("RUN_STARTED");
    expect(events.at(-1).type).toBe("RUN_FINISHED");
    expect((agent.state as any).groups).toEqual([{ ids: ["card", "stmt"], mainId: "card", reason: "금액과 가맹점이 맞습니다.", mismatch: "" }]);
    expect((agent.state as any).note).toContain("묶음 1개");
    // state.documents가 없으면 실행 전에 거절한다
    const bad = await handleGroupRun(new Request("http://test.local/x", { method: "POST", body: JSON.stringify({ threadId: "t", runId: "r", messages: [], tools: [], context: [], state: {} }) }), f.deps);
    expect(bad.status).toBe(400);
  });
});

describe("서류 종류 읽기", () => {
  it("지출 에이전트가 기록을 채울 때 서류 종류도 함께 돌려준다. 목록에 없는 종류는 받지 않는다", async () => {
    const f = fake([
      turn(["update_record", { date: "2026-11-18", amount: 26400, merchant: "가상몰(주)", docType: "거래명세서" }]),
      turn(["update_record", { item: "행사 다과", docType: "세금폭탄서" }]),
      turn(["finish", { summary: "행사 다과 구입.", checklist: [] }]),
    ]);
    const seen: string[] = [];
    const out = await runExpenseAgent({ messages: [{ role: "user", content: "영수증" }], record: {}, evidence: { kind: "receipt", hasImage: true, hasReason: false }, canAsk: false }, f.deps, { onDocType: (d) => void seen.push(d) });
    expect(out.docType).toBe("거래명세서");
    expect(seen).toEqual(["거래명세서"]);
    expect(out.record).toMatchObject({ amount: 26400, item: "행사 다과" });
    expect((out.record as any).docType).toBeUndefined(); // 기록 값에는 섞이지 않는다
  });
});
