// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 지출 에이전트 (/api/agent/expense). AG-UI 실행 한 번, 질문과 답 이어 붙이기, 진행 단계.
 *
 *   start(base, input)    새 대화를 열어 영수증과 메모를 맡긴다
 *   answer(base, input)   사용자의 답을 기다리던 질문(ask_user)에 답을 돌려주고 이어서 돌린다
 *   reset() / rest(guide) / fail()   처음으로 / 이미 있는 기록을 고칠 때 / 맡기기 전에 실패했을 때
 *   draftReceipt(…)       여러 장 올리기용: 묻지 않고 끝까지 돌려 초안 한 건을 돌려준다 (상태를 갖지 않는다)
 *
 * 에이전트 결과를 기록에 반영하는 규칙은 lib/flow.ts에 있다. 여기서는 결과가 반영된 기록을 돌려주기만 하고,
 * 저장하지 않는다. 확정은 사람이 한다.
 * 아직 여기 남아 있는 화면 문구: 실행이 실패했을 때의 기본 안내 한 줄.
 */
"use client";

import { HttpAgent } from "@ag-ui/client";
import { useRef, useState } from "react";
import { applyAgentRecord, fallbackSummary, lockedFields, recordValues } from "@/lib/flow";
import { maskText } from "@/lib/mask";
import type { ChecklistItem, Expense, Source } from "@/lib/types";
import { ASK_USER_TOOL, MANUAL, runOnce } from "./run-once";
import type { AgentQuestion, AgentStep, Phase } from "./types";

export interface Guide { checklist: ChecklistItem[]; sources: Source[] }
/** 에이전트에 함께 건네는 것 */
export interface AgentInput {
  /** 가린 사진. 없으면 기록에 붙어 있는 영수증 사진을 쓴다 */
  image?: string;
  memo: string;
  /** 지난 기록 (에이전트가 사업·예산 항목을 짐작하는 데 쓴다) */
  history: object[];
  /** 고를 수 있는 예산 항목 */
  categories: string[];
  org: string;
  funder: string;
  /** 지금 화면에서 보고 있는 사업·행사 */
  project?: string;
}
/** stale: 도는 사이에 대화를 버렸다 (화면을 떠났다). 결과를 쓰지 않는다 */
export type AgentOutcome = { record: Expense; error?: undefined; stale?: undefined } | { record?: undefined; error: string; stale?: undefined } | { record?: undefined; error?: undefined; stale: true };

const contextOf = (input: AgentInput) => [
  { description: "단체 이름", value: input.org },
  { description: "지원기관", value: input.funder },
  ...(input.project === undefined ? [] : [{ description: "지금 화면에서 보고 있는 사업·행사 (지출 날짜와 맞으면 project로 쓸 수 있음)", value: input.project }]),
].filter((c) => c.value);

export function useExpenseAgent() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [steps, setSteps] = useState<AgentStep[]>([]);
  const [questions, setQuestions] = useState<AgentQuestion[]>([]);
  const agentRef = useRef<HttpAgent | null>(null);
  const [pendingIds, setPendingIds] = useState<string[]>([]);
  const [guide, setGuide] = useState<Guide>({ checklist: [], sources: [] });
  /** 몇 번째 실행인지. 대화를 버리면 올려서, 그때 돌던 실행의 결과가 화면을 덮지 않게 한다 */
  const turn = useRef(0);

  /** 에이전트를 시작하거나, 질문에 답한 뒤 이어서 돌린다 (AG-UI run). */
  async function call(base: Expense, input: AgentInput, resume: boolean): Promise<AgentOutcome> {
    const mine = ++turn.current;
    setPhase("running");
    try {
      let agent = resume ? agentRef.current : null;
      const prev = (agent?.state ?? {}) as any;
      if (!agent) {
        setSteps([]);
        agent = new HttpAgent({ url: "/api/agent/expense" });
        agentRef.current = agent;
        const image = input.image ?? (base.evidence.kind === "receipt" ? base.evidence.image : undefined);
        const m = image?.match(/^data:(image\/[a-z+]+);base64,(.+)$/);
        const content: any[] = [{ type: "text", text: maskText(input.memo) }];
        if (m) content.push({ type: "image", source: { type: "data", value: m[2], mimeType: m[1] } });
        agent.addMessage({ id: crypto.randomUUID(), role: "user", content } as any);
      } else {
        // 사용자의 답을 기다리던 ask_user 호출마다 tool 메시지로 답을 돌려준다.
        const rv = recordValues(base);
        const answers: Record<string, unknown> = {};
        for (const q of questions) {
          const fields = q.field === "payer" || q.field === "reimbursement" ? ["payer", "reimbursement"] : [q.field];
          for (const f of fields) if (rv[f] !== undefined) answers[f] = rv[f];
        }
        for (const id of pendingIds) agent.addMessage({ id: crypto.randomUUID(), role: "tool", toolCallId: id, content: JSON.stringify({ answers, note: Object.keys(answers).length ? "사용자가 답했습니다." : "사용자가 답하지 않고 넘어갔습니다. 다시 묻지 말고 진행하세요." }) } as any);
      }
      agent.setState({
        record: recordValues(base),
        locked: lockedFields(base),
        aiFields: base.aiDrafted.filter((f) => f !== "summary"),
        evidence: { kind: base.evidence.kind, hasImage: !!base.evidence.image, hasReason: !!(base.evidence.reason ?? "").trim() },
        history: input.history, categories: input.categories,
        sources: prev.sources ?? [], searches: prev.searches ?? 0, asks: prev.asks ?? 0,
      });
      const pending = await runOnce(agent, [ASK_USER_TOOL], (s) => { if (turn.current === mine) setSteps((p) => [...p, s]); }, contextOf(input));
      if (turn.current !== mine) return { stale: true };
      const st = agent.state as any;
      let next = applyAgentRecord(base, st.record ?? {}, st.aiFields ?? [], pending.length ? "" : st.summary ?? "");
      if (st.docType && next.evidence.image) next = { ...next, evidence: { ...next.evidence, docType: String(st.docType) } };
      if (pending.length) {
        const calls = agent.messages.flatMap((msg: any) => (msg.role === "assistant" ? msg.toolCalls ?? [] : []));
        const qs: AgentQuestion[] = [];
        for (const id of pending) {
          try { qs.push(...(JSON.parse(calls.find((c: any) => c.id === id)?.function?.arguments ?? "{}").questions ?? [])); } catch { /* 형식이 다르면 질문 없이 넘어간다 */ }
        }
        setQuestions(qs); setPendingIds(pending); setPhase("ask");
      } else {
        if (!next.summary) next = { ...next, summary: fallbackSummary(next) };
        setQuestions([]); setPendingIds([]);
        setGuide({ checklist: st.checklist ?? [], sources: st.sources ?? [] });
        setPhase("done");
      }
      return { record: next };
    } catch (e: any) {
      if (turn.current !== mine) return { stale: true };
      setPhase("error");
      return { error: e.message || `에이전트가 작업을 마치지 못했습니다. ${MANUAL}` };
    }
  }

  return {
    phase, steps, questions, guide,
    start: (base: Expense, input: AgentInput) => call(base, input, false),
    answer: (base: Expense, input: AgentInput) => call(base, input, true),
    /** 대화를 버리고 처음으로 돌아간다. 돌고 있던 실행은 멈추고 결과를 쓰지 않는다. */
    reset: () => { turn.current += 1; try { agentRef.current?.abortRun(); } catch { /* 돌고 있지 않았다 */ } agentRef.current = null; setPendingIds([]); setPhase("idle"); setSteps([]); setQuestions([]); setGuide({ checklist: [], sources: [] }); },
    /** 실행 없이 쉬는 상태로 둔다. 이미 있는 기록을 고칠 때 그 기록의 확인할 자료를 깔아 둔다. */
    rest: (g: Guide) => { setPhase("idle"); setGuide(g); },
    /** 에이전트에 맡기기 전에 실패했다 (사진을 가리지 못한 경우). */
    fail: () => setPhase("error"),
  };
}
export type ExpenseAgent = ReturnType<typeof useExpenseAgent>;

/**
 * 영수증 한 장을 에이전트에 맡겨 초안을 만든다. 묻지 않고 끝까지 진행시킨다. 저장은 부른 쪽이 한다.
 * base에는 가린 사진이 이미 붙어 있어야 한다.
 */
export async function draftReceipt(base: Expense, input: AgentInput & { image: string }, onStep: (s: AgentStep) => void): Promise<Expense> {
  const agent = new HttpAgent({ url: "/api/agent/expense" });
  const m = input.image.match(/^data:(image\/[a-z+]+);base64,(.+)$/)!;
  agent.addMessage({ id: crypto.randomUUID(), role: "user", content: [{ type: "text", text: maskText(input.memo) }, { type: "image", source: { type: "data", value: m[2], mimeType: m[1] } }] } as any);
  agent.setState({
    record: recordValues(base), locked: lockedFields(base), aiFields: [],
    evidence: { kind: "receipt", hasImage: true, hasReason: false },
    history: input.history,
    categories: input.categories,
    sources: [], searches: 0, asks: 0,
  });
  await runOnce(agent, [], onStep, contextOf(input));
  const st = agent.state as any;
  let next = applyAgentRecord(base, st.record ?? {}, st.aiFields ?? [], st.summary ?? "");
  if (!next.summary) next = { ...next, summary: fallbackSummary(next) };
  if (st.docType) next = { ...next, evidence: { ...next.evidence, docType: String(st.docType) } };
  if (st.checklist?.length) next = { ...next, guidance: { query: "", sources: st.sources ?? [], checklist: st.checklist, searchedAt: new Date().toISOString() } };
  return next;
}
