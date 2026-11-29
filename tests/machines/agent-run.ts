import { HttpAgent } from "@ag-ui/client";
import { expect, vi } from "vitest";
import { MAX_TURNS } from "@/lib/agent";
import { ASK_USER_TOOL, CORS, handleExpenseRun } from "@/lib/agui-server";
import { MODEL_URL, type LinerDeps } from "@/lib/liner";
import { createLimiter, limitAgent } from "@/lib/rate-limit";
import type { PathScenario, Step } from "../helpers/machine";

const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let n = 0;
type Call = [string, object];
const turn = (...calls: Call[]) => () =>
  jsonRes({ choices: [{ message: { role: "assistant", content: null, tool_calls: calls.map(([name, args]) => ({ id: `call_${++n}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) } }] });

/** 모델 응답을 순서대로 돌려주는 가짜 Liner. */
function fake(turns: (() => Response)[]) {
  let i = 0;
  const urls: string[] = [];
  const deps: LinerDeps = {
    apiKey: "test-key", model: "liner-gpt-router", sleep: vi.fn(async () => {}), timeoutMs: 30_000,
    fetch: (async (url: any) => {
      urls.push(String(url));
      if (String(url) !== MODEL_URL) return jsonRes({ results: [] });
      const next = turns[i++];
      if (!next) throw new Error("모델 호출이 예상보다 많습니다");
      return next();
    }) as typeof fetch,
  };
  return { deps, modelCalls: () => urls.filter((u) => u === MODEL_URL).length };
}

const FULL = { date: "2026-11-18", amount: 26400, item: "행사 다과", project: "워크숍", paymentMethod: "personal" };
const receipt = { kind: "receipt", hasImage: true, hasReason: false };
const askTool = { name: ASK_USER_TOOL, description: "사용자에게 묻는다", parameters: { type: "object", properties: {} } };
const finish = turn(["finish", { summary: "워크숍 다과 구매.", checklist: [] }]);

export const AGENT_RUN_SCENARIOS: PathScenario[] = [
  { id: "agent-run/P01", title: "형식이 틀린 요청은 실행하지 않고 400으로 거절한다", path: ["run-post:post", "run-reject:bad_request"] },
  { id: "agent-run/P02", title: "호출 제한에 걸리면 실행하지 않고 429로 거절한다", path: ["run-post:post", "run-reject:limited"] },
  { id: "agent-run/P03", title: "묻지 않고 끝까지 정리한다", path: ["run-post:post", "run-start:accepted", "run-tool:tool", "run-finish:finish"] },
  { id: "agent-run/P04", title: "모르는 것을 묻고, 답을 받아 새 run에서 마무리한다", path: ["run-post:post", "run-start:accepted", "run-tool:tool", "run-ask:ask_user", "run-answer:answer", "run-start:accepted", "run-tool:tool", "run-finish:finish"] },
  { id: "agent-run/P05", title: "Liner가 오류를 내면 스트림 안의 RUN_ERROR로 알린다", path: ["run-post:post", "run-start:accepted", "run-error:liner_error"] },
  { id: "agent-run/P06", title: "모델이 끝내지 않아도 턴 한도에서 마무리한다", path: ["run-post:post", "run-start:accepted", "run-tool:tool", "run-finish:finish"] },
];

/** 한 번의 요청과 응답을 관측해 지나간 걸음으로 바꾼다. */
async function observe(res: Response, from = "start", via = "post"): Promise<{ steps: Step[]; events: any[] }> {
  const steps: Step[] = [{ from, event: via, to: "received" }];
  if (res.status !== 200) {
    expect(res.headers.get("content-type")).toContain("application/json");
    expect((await res.json()).error).toMatch(/[가-힣]/);
    steps.push({ from: "received", event: res.status === 429 ? "limited" : "bad_request", to: "rejected" });
    return { steps, events: [] };
  }
  const events = (await res.text()).split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
  for (const e of events) {
    if (e.type === "RUN_STARTED") steps.push({ from: "received", event: "accepted", to: "running" });
    else if (e.type === "ACTIVITY_SNAPSHOT" && e.content.tool !== ASK_USER_TOOL && e.content.tool !== "finish") steps.push({ from: "running", event: "tool", to: "running" });
    else if (e.type === "RUN_ERROR") steps.push({ from: "running", event: "liner_error", to: "error" });
    else if (e.type === "RUN_FINISHED") steps.push(e.outcome?.pendingToolCallIds?.length ? { from: "running", event: "ask_user", to: "asking" } : { from: "running", event: "finish", to: "done" });
  }
  return { steps, events };
}
const body = (over: object = {}) => ({ threadId: "t1", runId: "r1", messages: [{ id: "u1", role: "user", content: "워크숍 다과 26,400원" }], tools: [], context: [], state: { record: {}, evidence: receipt }, ...over });
const post = (b: unknown) => new Request("http://test.local/api/agent/expense", { method: "POST", headers: { "x-forwarded-for": "203.0.113.5" }, body: typeof b === "string" ? b : JSON.stringify(b) });

const runs: Record<string, () => Promise<Step[]>> = {
  async "agent-run/P01"() {
    const f = fake([]);
    const out: Step[] = [];
    for (const b of ["{not json", { hello: 1 }, body({ messages: [] }), body({ messages: [{ id: "u", role: "user", content: [{ type: "image", source: { type: "data", value: "AAAA", mimeType: "image/gif" } }] }] })]) {
      const { steps } = await observe(await handleExpenseRun(post(b), f.deps));
      out.push(...(out.length ? [] : steps));
      expect(steps.at(-1)!.to).toBe("rejected");
    }
    expect(f.modelCalls(), "거절한 요청은 모델을 부르지 않는다").toBe(0);
    return out;
  },
  async "agent-run/P02"() {
    const f = fake([finish, finish]);
    const limiter = createLimiter({ burst: 1, burstMs: 60_000, daily: 9, globalDaily: 9 }, () => 0);
    const route = (req: Request) => limitAgent(req, CORS, limiter) ?? handleExpenseRun(req, f.deps);
    await (await route(post(body({ state: { record: FULL, evidence: receipt } })))).text();
    const res = await route(post(body()));
    expect(res.headers.get("Retry-After")).toBe("60");
    const { steps } = await observe(res);
    expect(f.modelCalls(), "거절한 요청은 모델을 부르지 않는다").toBe(1);
    return steps;
  },
  async "agent-run/P03"() {
    const f = fake([turn(["update_record", FULL], ["check_bundle", {}]), finish]);
    const { steps, events } = await observe(await handleExpenseRun(post(body()), f.deps));
    expect(events.at(-1).result).toMatchObject({ status: "done" });
    expect(events.at(-1).outcome).toBeUndefined();
    return steps;
  },
  async "agent-run/P04"() {
    let cur = fake([turn(["update_record", FULL]), turn(["ask_user", { questions: [{ field: "purpose", text: "무엇을 위해 사셨나요?" }] }])]);
    const seen: Step[] = [];
    let via: [string, string] = ["start", "post"];
    const agent = new HttpAgent({ url: "http://test.local/api/agent/expense", threadId: "t1", initialState: { record: {}, locked: [], evidence: receipt, history: [] } });
    agent.fetch = (async (url: any, init: any) => {
      const res = await handleExpenseRun(new Request(String(url), { method: "POST", headers: init.headers, body: init.body }), cur.deps);
      const { steps } = await observe(res.clone(), ...via);
      seen.push(...steps);
      return res;
    }) as any;
    agent.addMessage({ id: "u1", role: "user", content: "워크숍 다과 26,400원" } as any);
    let pending: string[] = [];
    await agent.runAgent({ tools: [askTool] as any }, { onRunFinishedEvent: (p: any) => { pending = p.outcome === "success" ? p.pendingToolCallIds : (p.event?.outcome?.pendingToolCallIds ?? []); } });
    expect(pending).toHaveLength(1);
    // 화면이 답을 tool 메시지로 붙여 다시 실행한다. 서버는 그 사이 아무것도 기억하지 않는다.
    const st: any = agent.state;
    expect(st.asks).toBe(1);
    agent.setState({ ...st, record: { ...st.record, purpose: "워크숍 다과 구매" }, locked: ["purpose"] });
    agent.addMessage({ id: "t1", role: "tool", toolCallId: pending[0], content: JSON.stringify({ answers: { purpose: "워크숍 다과 구매" } }) } as any);
    cur = fake([turn(["check_bundle", {}]), finish]);
    via = ["asking", "answer"];
    await agent.runAgent({ tools: [askTool] as any });
    expect((agent.state as any).record).toMatchObject({ ...FULL, purpose: "워크숍 다과 구매" });
    expect((agent.state as any).summary).toBe("워크숍 다과 구매.");
    return seen;
  },
  async "agent-run/P05"() {
    const out: Step[] = [];
    for (const [status, word] of [[401, "키"], [402, "크레딧"], [500, ""]] as const) {
      const f = fake([() => jsonRes({ error: { code: "x" } }, status), () => jsonRes({ error: { code: "x" } }, status)]);
      const { steps, events } = await observe(await handleExpenseRun(post(body()), f.deps));
      expect(events.at(-1).type).toBe("RUN_ERROR");
      expect(events.at(-1).message).toMatch(/[가-힣]/);
      if (word) expect(events.at(-1).message).toContain(word);
      if (!out.length) out.push(...steps);
    }
    return out;
  },
  async "agent-run/P06"() {
    const f = fake(Array.from({ length: MAX_TURNS }, () => turn(["check_bundle", {}])));
    const { steps, events } = await observe(await handleExpenseRun(post(body({ state: { record: { item: "다과", project: "워크숍" }, evidence: receipt } })), f.deps));
    expect(f.modelCalls()).toBe(MAX_TURNS);
    expect(events.at(-1).type).toBe("RUN_FINISHED");
    return steps;
  },
};
export const runAgentScenario = (s: PathScenario) => runs[s.id]();
