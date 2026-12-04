// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 묶음 에이전트 (/api/agent/group). 따로 올라온 서류 가운데 같은 거래의 것을 찾아 합치자고 제안한다.
 * 합치는 것은 사람이 누를 때만 한다 (화면이 persist를 부른다). 여기서는 제안만 들고 있다.
 * 아직 여기 남아 있는 화면 문구: 견줄 서류가 모자랄 때, 찾지 못했을 때, 실패했을 때의 안내.
 */
"use client";

import { HttpAgent } from "@ag-ui/client";
import { useState } from "react";
import { stillValid, toGroupDocs, type GroupProposal } from "@/lib/group";
import type { Expense } from "@/lib/types";
import { MANUAL, runOnce } from "./run-once";
import type { AgentStep, Phase } from "./types";

export function useGroupAgent() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [steps, setSteps] = useState<AgentStep[]>([]);
  const [groups, setGroups] = useState<GroupProposal[]>([]);
  const [note, setNote] = useState("");
  const reset = () => { setPhase("idle"); setSteps([]); setGroups([]); setNote(""); };

  /**
   * 묶음 에이전트를 돌린다. pool은 합칠 수 있는 서류를 지금 기록에서 다시 읽어 준다.
   * quiet면 견줄 서류가 없을 때나 실패했을 때 조용히 넘어간다. locked는 마감된 사업일 때의 안내다.
   */
  async function run(pool: () => Expense[], { quiet = false, locked = "" }: { quiet?: boolean; locked?: string } = {}) {
    // 마감된 사업의 기록은 합칠 수 없으므로 찾지도 않는다.
    if (locked) { reset(); if (!quiet) { setNote(locked); setPhase("done"); } return; }
    const docs = toGroupDocs(pool());
    if (docs.length < 2) { reset(); if (!quiet) { setNote("견줄 서류가 두 장보다 적습니다."); setPhase("done"); } return; }
    setPhase("running"); setSteps([]); setGroups([]); setNote("");
    try {
      const agent = new HttpAgent({ url: "/api/agent/group" });
      agent.addMessage({ id: crypto.randomUUID(), role: "user", content: "따로 올라온 서류 가운데 같은 거래의 서류를 찾아 묶음을 제안해 주세요." } as any);
      agent.setState({ documents: docs, groups: [], note: "" });
      await runOnce(agent, [], (s) => setSteps((p) => [...p, s]));
      const st = agent.state as any;
      // 서버가 준 제안도 지금 기록과 견줘 한 번 더 걸러 낸다.
      const found = stillValid(st.groups, toGroupDocs(pool()));
      setGroups(found); setNote(found.length ? "" : String(st.note || "한 거래로 묶을 서류를 찾지 못했습니다.")); setPhase("done");
    } catch (e: any) {
      if (quiet) return reset();
      setNote((e.message || "서류를 살피지 못했습니다.").replace(MANUAL, "지출 상세의 \"자료 붙이기\"로 직접 묶을 수 있습니다.")); setPhase("error");
    }
  }
  /** 제안 하나를 목록에서 뺀다 (받아들였거나 따로 두기로 했을 때). */
  const drop = (g: GroupProposal) => setGroups((gs) => gs.filter((x) => x !== g));

  return { phase, steps, groups, note, run, reset, drop };
}
export type GroupAgent = ReturnType<typeof useGroupAgent>;
