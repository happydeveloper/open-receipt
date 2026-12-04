// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 마감 점검 에이전트 (/api/agent/close). 한 사업의 기록을 훑어 브리핑과 보완 요청 문안을 준비한다.
 * 기록을 바꾸지 않고, 메시지를 보내지도 않는다.
 * 아직 여기 남아 있는 화면 문구: 실패했을 때의 안내 한 줄.
 */
"use client";

import { HttpAgent } from "@ag-ui/client";
import { useState } from "react";
import type { Expense } from "@/lib/types";
import { MANUAL, runOnce } from "./run-once";
import type { AgentStep, CloseResult, Phase } from "./types";

export function useCloseAgent() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [steps, setSteps] = useState<AgentStep[]>([]);
  const [out, setOut] = useState<CloseResult | null>(null);
  const [error, setError] = useState("");

  /** 그 사업의 기록(mine)을 점검시킨다. 사진은 보내지 않고 붙어 있는지만 알린다. */
  async function run(project: string, mine: Expense[]) {
    setPhase("running"); setSteps([]); setOut(null); setError("");
    try {
      const records = mine.map((e) => ({ ...e, guidance: undefined, evidence: { ...e.evidence, image: e.evidence.image ? "attached" : undefined } }));
      const agent = new HttpAgent({ url: "/api/agent/close", initialState: { project, records } });
      agent.addMessage({ id: crypto.randomUUID(), role: "user", content: `"${project}" 사업의 정산 마감 전 점검을 해 주세요.` } as any);
      await runOnce(agent, [], (s) => setSteps((p) => [...p, s]));
      const st = agent.state as any;
      setOut({ briefing: st.briefing ?? "", requests: st.requests ?? [] }); setPhase("done");
    } catch (e: any) {
      setError((e.message || "마감 점검을 마치지 못했습니다.").replace(MANUAL, "아래 목록에서 직접 확인할 수 있습니다.")); setPhase("error");
    }
  }
  /** 기록이 바뀌면 앞의 점검 결과는 낡은 것이다. 지운다. */
  const reset = () => { setPhase("idle"); setSteps([]); setOut(null); setError(""); };

  return { phase, steps, out, error, run, reset };
}
export type CloseAgent = ReturnType<typeof useCloseAgent>;
