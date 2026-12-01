import { describe, expect, it, vi } from "vitest";
import { HttpAgent } from "@ag-ui/client";
import { EventSchemas } from "@ag-ui/core/schemas";
import { runReturnAgent, type AgentStep } from "@/lib/agent";
import { handleReturnRun } from "@/lib/agui-server";
import { MODEL_URL, SEARCH_URL, type LinerDeps } from "@/lib/liner";
import { demoSnackExpense } from "@/lib/seed";
import { attachReturnGuidance, confirmExpense, openItems, returnExpense } from "@/lib/status";
import { mergeExpenses } from "@/lib/sync-merge";

const AT = "2026-11-21T09:00:00.000Z";
const REASON = "3만원이 넘는데 간이영수증만 있습니다. 카드전표를 첨부해 주세요.";
const pending = () => demoSnackExpense(); // 승인 대기 건
const guidance = {
  query: "", searchedAt: "2026-11-21T09:01:00.000Z",
  sources: [{ title: "지방보조금 정산 안내", url: "https://example.go.kr/a", description: "", hostname: "example.go.kr", date: "2026-03-02" }],
  checklist: [{ text: "3만원을 넘는 지출은 적격증빙을 갖추도록 안내되어 있습니다.", sourceUrl: "https://example.go.kr/a" }],
};

describe("되돌린 사유의 근거", () => {
  it("찾은 근거는 되돌림에 붙는다. 사유와 되돌린 사람은 그대로이고 상태도 바뀌지 않는다", () => {
    const back = returnExpense(pending(), "박대표", REASON, AT);
    const withGrounds = attachReturnGuidance(back, guidance);
    expect(withGrounds.returned).toEqual({ by: "박대표", reason: REASON, at: AT, guidance });
    expect(withGrounds.status).toBe("draft");
    expect(openItems(withGrounds).map((o) => o.code)).toContain("returned");
  });
  it("되돌린 적이 없거나 이미 다시 확정한 기록에는 붙지 않는다. 다시 확정하면 근거도 함께 지워진다", () => {
    expect(attachReturnGuidance(pending(), guidance)).toEqual(pending());
    const again = confirmExpense(attachReturnGuidance(returnExpense(pending(), "박대표", REASON, AT), guidance), "김○○");
    expect(again.returned).toBeUndefined();
    expect(again.status).toBe("pending_approval");
    expect(attachReturnGuidance(again, guidance).returned).toBeUndefined();
  });
  it("다른 기기로 전해진다: 근거를 붙인 쪽이 나중이면 합친 기록에 근거가 남는다", () => {
    const back = { ...returnExpense(pending(), "박대표", REASON, AT), updatedAt: AT };
    const later = { ...attachReturnGuidance(back, guidance), updatedAt: "2026-11-21T09:01:00.000Z" };
    const merged = mergeExpenses([back], [later], {}, {}).expenses[0];
    expect(merged.returned?.guidance?.checklist).toHaveLength(1);
  });
});

/* ---------- 되돌림 근거 에이전트 (Liner는 모의) ---------- */

const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let n = 0;
const turn = (...calls: [string, object][]) =>
  jsonRes({ choices: [{ message: { role: "assistant", content: null, tool_calls: calls.map(([name, args]) => ({ id: `call_${++n}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) } }] });
function fake(modelTurns: (() => Response)[], searches: object[][] = []) {
  const calls: { url: string; body: any; headers: any }[] = [];
  let mi = 0, si = 0;
  const deps: LinerDeps = {
    apiKey: "test-key", model: "liner-gpt-router", sleep: vi.fn(async () => {}), timeoutMs: 30_000,
    fetch: (async (url: any, init: any) => {
      calls.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers });
      if (String(url) === SEARCH_URL) return jsonRes({ results: searches[si++] ?? [] });
      const next = modelTurns[mi++];
      if (!next) throw new Error("모델 호출이 예상보다 많습니다");
      return next();
    }) as typeof fetch,
  };
  return { deps, calls, modelCalls: () => calls.filter((c) => c.url === MODEL_URL), searchCalls: () => calls.filter((c) => c.url === SEARCH_URL) };
}
const found = [
  { title: "지방보조금 정산 안내", url: "https://example.go.kr/a", description: "3만원 초과 지출은 카드전표 등 적격증빙을 갖춘다", date: "2026-03-02" },
  { title: "회계 실무", url: "https://example.org/b", description: "간이영수증은 소액에만 쓴다" },
];
const record = { date: "2026-11-18", item: "행사 다과", amount: 26400, payment: "개인 선결제", evidence: "영수증 첨부" };

describe("되돌림 근거 에이전트", () => {
  it("사유로 Liner Search를 부르고, 검색 결과에 실제로 있는 주소가 달린 근거만 남긴다. 판정 표현은 걸러진다", async () => {
    const steps: AgentStep[] = [];
    const f = fake([
      () => turn(["search_guidelines", { query: "보조금 간이영수증 3만원 초과 적격증빙" }]),
      () => turn(["finish", { grounds: [
        { text: "3만원을 넘는 지출은 카드전표 등 적격증빙을 갖추도록 안내되어 있습니다.", sourceUrl: "https://example.go.kr/a" },
        { text: "지어낸 근거입니다.", sourceUrl: "https://nowhere.example/x" },
        { text: "간이영수증만 내면 규정 위반입니다.", sourceUrl: "https://example.org/b" },
      ] }]),
    ], [found]);
    const out = await runReturnAgent({ reason: `${REASON} 문의 010-1234-5678`, record, context: ["지원기관: 서울시"] }, f.deps, { onStep: (s) => void steps.push(s) });
    expect(out.grounds).toEqual([
      { text: "3만원을 넘는 지출은 카드전표 등 적격증빙을 갖추도록 안내되어 있습니다.", sourceUrl: "https://example.go.kr/a" },
      { text: "확인이 필요합니다.", sourceUrl: "https://example.org/b" },
    ]);
    expect(out.sources.map((s) => s.url)).toEqual(["https://example.go.kr/a", "https://example.org/b"]);
    expect(f.searchCalls()).toHaveLength(1);
    expect(f.searchCalls()[0].headers["x-api-key"]).toBe("test-key");
    // 모델에는 사유(전화번호는 가림), 지출 요약, 지원기관이 간다. 쓸 수 있는 도구는 검색과 마무리뿐이다.
    const first = f.modelCalls()[0].body;
    expect(first.tools.map((t: any) => t.function.name)).toEqual(["search_guidelines", "finish"]);
    const user = first.messages.find((m: any) => m.role === "user").content;
    expect(user).toContain("간이영수증만 있습니다");
    expect(user).toContain("[전화번호 가림]");
    expect(user).not.toContain("010-1234-5678");
    expect(user).toContain("지원기관: 서울시");
    expect(steps.at(-1)).toMatchObject({ tool: "finish", detail: "관련 지침 2건" });
  });
  it("검색하지 않고 끝내려 하면 한 번 돌려보내고, 관련 지침이 없으면 빈 근거로 끝낸다", async () => {
    const f = fake([
      () => turn(["finish", { grounds: [] }]),
      () => turn(["search_guidelines", { query: "행사 다과 증빙" }]),
      () => turn(["finish", { grounds: [] }]),
    ], [[]]);
    const out = await runReturnAgent({ reason: REASON, record }, f.deps);
    expect(out).toEqual({ grounds: [], sources: [], searches: 1 });
    expect(JSON.parse(f.modelCalls()[1].body.messages.at(-1).content).error).toContain("아직 검색하지 않았습니다");
  });
  it("AG-UI 왕복: 근거와 출처가 상태로 전달되고, 사유가 없으면 400, Liner 오류는 RUN_ERROR", async () => {
    const f = fake([
      () => turn(["search_guidelines", { query: "간이영수증 적격증빙" }]),
      () => turn(["finish", { grounds: [{ text: "적격증빙을 갖추도록 안내되어 있습니다.", sourceUrl: "https://example.go.kr/a" }] }]),
    ], [found]);
    const events: any[] = [];
    const agent = new HttpAgent({ url: "http://test.local/api/agent/return", threadId: "t", initialState: { reason: REASON, record } });
    agent.fetch = (async (url: any, init: any) => handleReturnRun(new Request(String(url), { method: "POST", headers: init.headers, body: init.body }), f.deps)) as any;
    agent.addMessage({ id: "u1", role: "user", content: "근거를 찾아 주세요." } as any);
    await agent.runAgent({ tools: [] }, { onEvent: ({ event }) => void events.push(event) });
    for (const e of events) expect(EventSchemas.safeParse(e).success, `${e.type} 형식`).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: "RUN_FINISHED", result: { status: "done", grounds: 1 } });
    const st: any = agent.state;
    expect(st.grounds).toEqual([{ text: "적격증빙을 갖추도록 안내되어 있습니다.", sourceUrl: "https://example.go.kr/a" }]);
    expect(st.sources).toMatchObject([{ title: "지방보조금 정산 안내", hostname: "example.go.kr", date: "2026-03-02" }]);

    const body = (state: object) => new Request("http://test.local/api/agent/return", { method: "POST", body: JSON.stringify({ threadId: "t", runId: "r", messages: [], tools: [], context: [], state }) });
    expect((await handleReturnRun(body({ record }), f.deps)).status).toBe(400);
    const broke = fake([() => jsonRes({ error: { code: "insufficient_quota" } }, 402)]);
    const text = await (await handleReturnRun(body({ reason: REASON, record }), broke.deps)).text();
    expect(text).toContain("RUN_ERROR");
    expect(text).toContain("Liner 크레딧이 부족합니다");
  });
});
