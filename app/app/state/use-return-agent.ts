// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 되돌림 근거 에이전트 (/api/agent/return). 되돌린 사유와 관련된 공개 지침을 Liner로 찾아 기록에 붙인다.
 * 사유와 지출 요약만 보내고, 사람 이름과 사진은 보내지 않는다. 되돌리기는 이미 끝난 뒤의 일이라
 * 실패해도 되돌린 것은 남는다.
 * 아직 여기 남아 있는 화면 문구: 실패했을 때의 안내 한 줄.
 */
"use client";

import { HttpAgent } from "@ag-ui/client";
import { useState } from "react";
import { evidenceLabel } from "@/lib/csv";
import { maskText } from "@/lib/mask";
import { attachReturnGuidance } from "@/lib/status";
import { PAYMENT_LABEL, type ChecklistItem, type Expense, type Source } from "@/lib/types";
import { MANUAL, runOnce } from "./run-once";
import type { AgentStep, Phase } from "./types";
import type { Records } from "./use-records";

export function useReturnAgent({ records, stampNow }: { records: Records; stampNow: () => string }) {
  // 어느 기록인지, 진행 단계, 오류
  const [grounds, setGrounds] = useState<{ id: string; phase: Phase; steps: AgentStep[]; err: string }>({ id: "", phase: "idle", steps: [], err: "" });

  async function find(e: Expense) {
    if (!e.returned) return;
    setGrounds({ id: e.id, phase: "running", steps: [], err: "" });
    try {
      const { settings } = records.latest();
      const record = { date: e.date, item: e.item, amount: e.amount, payment: e.paymentMethod ? PAYMENT_LABEL[e.paymentMethod] : "", purpose: e.purpose, budgetCategory: e.budgetCategory, evidence: evidenceLabel(e) };
      const agent = new HttpAgent({ url: "/api/agent/return", initialState: { reason: maskText(e.returned.reason), record } });
      agent.addMessage({ id: crypto.randomUUID(), role: "user", content: "이 사유와 관련된 공개 지침을 찾아 주세요." } as any);
      const context = [{ description: "단체 이름", value: settings.org }, { description: "지원기관", value: settings.funder }].filter((c) => c.value);
      await runOnce(agent, [], (st) => setGrounds((g) => (g.id === e.id ? { ...g, steps: [...g.steps, st] } : g)), context);
      const st = agent.state as any;
      const guidance = { query: "", sources: (st.sources ?? []) as Source[], checklist: (st.grounds ?? []) as ChecklistItem[], searchedAt: stampNow() };
      // 찾는 동안 기록이 바뀌었을 수 있으니 지금 목록에 붙인다. 그 사이 다시 확정했으면 붙이지 않는다.
      records.persist(records.latest().list.map((x) => (x.id === e.id && x.returned?.at === e.returned!.at ? attachReturnGuidance(x, guidance) : x)));
      setGrounds((g) => (g.id === e.id ? { ...g, phase: "done" } : g));
    } catch (er: any) {
      setGrounds((g) => (g.id === e.id ? { ...g, phase: "error", err: (er.message || "근거를 찾지 못했습니다.").replace(MANUAL, "되돌린 것은 저장되었습니다. 근거는 다시 찾을 수 있습니다.") } : g));
    }
  }

  return { grounds, find };
}
export type ReturnAgent = ReturnType<typeof useReturnAgent>;
