// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * AG-UI run 한 번을 돌리는 도우미. 지출·마감 점검·묶음 에이전트가 함께 쓴다.
 * 실패 안내 문구가 여기 남아 있다 (서버가 준 오류 글과 같은 자리에 실려 화면까지 가기 때문이다).
 */
import type { HttpAgent } from "@ag-ui/client";
import type { AgentStep } from "./types";

export const MANUAL = "직접 입력으로 계속할 수 있습니다.";

export const ASK_USER_TOOL = {
  name: "ask_user",
  description: "에이전트가 스스로 알 수 없는 정보를 사용자에게 묻는다. 화면에 질문 카드를 띄우고 답을 받아 돌려준다.",
  parameters: {
    type: "object",
    properties: { questions: { type: "array", items: { type: "object", properties: { field: { type: "string" }, text: { type: "string" } }, required: ["field", "text"] } } },
    required: ["questions"],
  },
};

/**
 * AG-UI run 한 번. 진행 단계(ACTIVITY_SNAPSHOT)는 오는 대로 화면에 보여 주고,
 * 끝나면 사용자의 답을 기다리는 도구 호출 id 목록을 돌려준다.
 */
export async function runOnce(agent: HttpAgent, tools: object[], onStep: (s: AgentStep) => void, context: { description: string; value: string }[] = []): Promise<string[]> {
  let failure = "";
  let pending: string[] = [];
  const timer = setTimeout(() => { failure = `응답이 늦어 중단했습니다. ${MANUAL}`; agent.abortRun(); }, 110_000);
  try {
    await agent.runAgent(
      { tools: tools as any, context },
      {
        onActivitySnapshotEvent: ({ event }) => { const c = event.content as any; if (c?.label) onStep({ tool: String(c.tool ?? ""), label: String(c.label), detail: c.detail ? String(c.detail) : undefined }); },
        onRunErrorEvent: ({ event }) => { failure = event.message; },
        onRunFinishedEvent: (p) => { if (p.outcome === "success") pending = p.pendingToolCallIds; },
      },
    );
  } catch (e: any) {
    if (!failure && /^HTTP 429/.test(String(e?.message))) failure = "요청이 많아 에이전트가 잠시 쉬고 있습니다. 조금 뒤 다시 시도하거나 직접 입력으로 계속해 주세요.";
    if (!failure) failure = e instanceof TypeError ? `네트워크에 연결하지 못했습니다. ${MANUAL}` : `에이전트가 작업을 마치지 못했습니다. ${MANUAL}`;
  } finally {
    clearTimeout(timer);
  }
  if (failure) throw new Error(failure);
  return pending;
}
