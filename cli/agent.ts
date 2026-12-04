// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 에이전트 호출 (AG-UI). 웹 앱이 부르는 것과 같은 엔드포인트를 같은 내용으로 부른다.
 *
 *   draftReceipt   지출 에이전트 (/api/agent/expense). 가린 사진 한 장을 묻지 않고 끝까지 진행시켜 초안을 만든다
 *   closeCheck     마감 점검 에이전트 (/api/agent/close). 브리핑과 보완 요청 문안
 *   returnGrounds  되돌림 근거 에이전트 (/api/agent/return). 사유와 관련된 공개 지침
 *
 * 사진은 가린 사본만 보내고, 메모와 사유의 전화번호·주민번호·카드번호는 가려서 보낸다.
 * 서버가 잠시 쉬라고 하면(429) 얼마나 기다리라고 했는지(Retry-After)를 오류에 실어 부른 쪽이 다시 시도한다.
 */
import { HttpAgent } from "@ag-ui/client";
import { evidenceLabel } from "@/lib/csv";
import { applyAgentRecord, fallbackSummary, lockedFields, recordValues } from "@/lib/flow";
import { maskText } from "@/lib/mask";
import { PAYMENT_LABEL, type ChecklistItem, type Expense, type Guidance, type Source } from "@/lib/types";
import { runOnce } from "../app/app/state/run-once";
import type { AgentStep } from "../app/app/state/types";

/** 에이전트가 일을 마치지 못했다. retryAfter가 있으면 그만큼(초) 기다렸다가 다시 해 볼 만하다. */
export class AgentError extends Error {
  constructor(message: string, readonly retryAfter: number | null, readonly network: boolean) { super(message); }
}

export interface AgentInput {
  memo: string;
  history: object[];
  categories: string[];
  org: string;
  funder: string;
}
const contextOf = (input: { org: string; funder: string }) => [{ description: "단체 이름", value: input.org }, { description: "지원기관", value: input.funder }].filter((c) => c.value);
const MANUAL_TAIL = / ?직접 입력으로 계속할 수 있습니다\.| ?조금 뒤 다시 시도하거나 직접 입력으로 계속해 주세요\./;

/** run 한 번. 서버의 답(상태 코드, Retry-After)을 옆에서 적어 두었다가 실패하면 오류에 싣는다. */
async function run(server: string, path: string, setup: (agent: HttpAgent) => void, onStep: (s: AgentStep) => void, context: { description: string; value: string }[]): Promise<any> {
  let status = 0;
  let retryAfter: number | null = null;
  let network = false;
  const spy: typeof fetch = async (input: any, init?: any) => {
    try {
      const res = await fetch(input, init);
      status = res.status;
      const ra = Number(res.headers.get("retry-after"));
      retryAfter = res.status === 429 ? (Number.isFinite(ra) && ra > 0 ? ra : 5) : null;
      return res;
    } catch (e) {
      network = true;
      throw e;
    }
  };
  const agent = new HttpAgent({ url: `${server}${path}`, fetch: spy as any });
  setup(agent);
  try {
    await runOnce(agent, [], onStep, context);
  } catch (e: any) {
    const text = String(e?.message || "에이전트가 작업을 마치지 못했습니다.").replace(MANUAL_TAIL, "").trim();
    throw new AgentError(status === 429 ? "요청이 많아 에이전트가 잠시 쉬고 있습니다." : text, retryAfter, network || /네트워크/.test(text));
  }
  return agent.state as any;
}

/** 영수증 한 장을 지출 에이전트에 맡겨 초안을 만든다. base에는 가린 사진이 이미 붙어 있어야 한다. 저장은 부른 쪽이 한다. */
export async function draftReceipt(server: string, base: Expense, image: string, input: AgentInput, onStep: (s: AgentStep) => void = () => {}): Promise<Expense> {
  const m = image.match(/^data:(image\/[a-z+]+);base64,(.+)$/s);
  if (!m) throw new AgentError("가린 사진을 만들지 못했습니다.", null, false);
  const st = await run(server, "/api/agent/expense", (agent) => {
    agent.addMessage({ id: crypto.randomUUID(), role: "user", content: [{ type: "text", text: maskText(input.memo) }, { type: "image", source: { type: "data", value: m[2], mimeType: m[1] } }] } as any);
    agent.setState({
      record: recordValues(base), locked: lockedFields(base), aiFields: [],
      evidence: { kind: "receipt", hasImage: true, hasReason: false },
      history: input.history, categories: input.categories,
      sources: [], searches: 0, asks: 0,
    });
  }, onStep, contextOf(input));
  let next = applyAgentRecord(base, st.record ?? {}, st.aiFields ?? [], st.summary ?? "");
  if (!next.summary) next = { ...next, summary: fallbackSummary(next) };
  if (st.docType) next = { ...next, evidence: { ...next.evidence, docType: String(st.docType) } };
  if (st.checklist?.length) next = { ...next, guidance: { query: "", sources: st.sources ?? [], checklist: st.checklist, searchedAt: new Date().toISOString() } };
  return next;
}

export interface CloseResult { briefing: string; requests: { id: string; item: string; amount: number; to: string; message: string }[] }
/** 그 사업의 기록을 마감 점검 에이전트에 맡긴다. 사진은 보내지 않고 붙어 있는지만 알린다. 기록을 바꾸지 않는다. */
export async function closeCheck(server: string, project: string, mine: Expense[], onStep: (s: AgentStep) => void = () => {}): Promise<CloseResult> {
  const records = mine.map((e) => ({ ...e, guidance: undefined, mergedFrom: undefined, evidence: { ...e.evidence, image: e.evidence.image ? "attached" : undefined, extra: e.evidence.extra?.map((a) => ({ ...a, image: a.image ? "attached" : undefined })) } }));
  const st = await run(server, "/api/agent/close", (agent) => {
    agent.setState({ project, records });
    agent.addMessage({ id: crypto.randomUUID(), role: "user", content: `"${project}" 사업의 정산 마감 전 점검을 해 주세요.` } as any);
  }, onStep, []);
  return { briefing: st.briefing ?? "", requests: st.requests ?? [] };
}

/** 되돌린 사유와 관련된 공개 지침을 찾는다. 사유와 지출 요약만 보내고, 사람 이름과 사진은 보내지 않는다. */
export async function returnGrounds(server: string, e: Expense, who: { org: string; funder: string }, at: string, onStep: (s: AgentStep) => void = () => {}): Promise<Guidance> {
  const record = { date: e.date, item: e.item, amount: e.amount, payment: e.paymentMethod ? PAYMENT_LABEL[e.paymentMethod] : "", purpose: e.purpose, budgetCategory: e.budgetCategory, evidence: evidenceLabel(e) };
  const st = await run(server, "/api/agent/return", (agent) => {
    agent.setState({ reason: maskText(e.returned?.reason ?? ""), record });
    agent.addMessage({ id: crypto.randomUUID(), role: "user", content: "이 사유와 관련된 공개 지침을 찾아 주세요." } as any);
  }, onStep, contextOf(who));
  return { query: "", sources: (st.sources ?? []) as Source[], checklist: (st.grounds ?? []) as ChecklistItem[], searchedAt: at };
}
