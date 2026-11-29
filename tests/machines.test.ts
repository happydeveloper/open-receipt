/**
 * 객체별 상태도를 실제 코드와 견주는 테스트. 상태도는 lib/system-map.ts에 있고,
 * 여기서 돌린 시나리오 목록이 tests/SCENARIOS.md가 된다.
 *
 * 시나리오 문서를 다시 만들려면: UPDATE_SCENARIOS=1 npm test
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_DIAGRAMS, diagramProblems, STATE_DIAGRAMS, transitionsOf } from "@/lib/system-map";
import { layoutProblems } from "@/lib/system-map-layout";
import { checkMachine, checkPaths, pathProblems, registerPaths, rows } from "./helpers/machine";
import { AGENT_RUN_SCENARIOS, runAgentScenario } from "./machines/agent-run";
import { expenseAdapter } from "./machines/expense";
import { ledgerAdapter } from "./machines/ledger";
import { rateLimitAdapter, waitlistAdapter } from "./machines/limits";
import { sponsorViewAdapter, SYNC_RUN_SCENARIOS, runSyncScenario, syncDocAdapter, syncRecordAdapter } from "./machines/sync";
import { renderScenarios } from "./scenario-doc";
import { NAV_SCENARIOS, UI_SCENARIOS, navProblems } from "./ui-scenarios";

describe("구조도 자체", () => {
  for (const d of ALL_DIAGRAMS) it(`${d.title} [${d.id}]: 선이 모두 이어져 있고 겹친 자리가 없다`, () => expect(diagramProblems(d)).toEqual([]));
  it("상태도마다 단위 테스트나 브라우저 테스트가 붙어 있다", () => {
    const unit = ["expense", "agent-run", "sync-run", "sync-doc", "sync-record", "sponsor-view", "ledger", "rate-limit", "waitlist"];
    const browser = Object.keys(UI_SCENARIOS);
    expect(STATE_DIAGRAMS.map((d) => d.id).sort()).toEqual([...unit, ...browser].sort());
  });
});

checkMachine("expense", expenseAdapter);
checkPaths("agent-run", AGENT_RUN_SCENARIOS, runAgentScenario);
checkPaths("sync-run", SYNC_RUN_SCENARIOS, runSyncScenario);
checkMachine("sync-doc", syncDocAdapter);
checkMachine("sync-record", syncRecordAdapter);
checkMachine("sponsor-view", sponsorViewAdapter);
checkMachine("ledger", ledgerAdapter);
checkMachine("rate-limit", rateLimitAdapter);
checkMachine("waitlist", waitlistAdapter);

// 화면 상태도와 화면 이동은 브라우저 테스트(e2e/system.spec.ts)가 돌린다.
// 여기서는 그 시나리오가 그림의 모든 선을 지나는지만 확인한다.
describe("브라우저 시나리오의 빠짐 확인", () => {
  for (const [id, scenarios] of Object.entries(UI_SCENARIOS)) {
    registerPaths(id, scenarios);
    it(`${id}: 시나리오가 그림의 모든 전이를 지난다`, () => expect(pathProblems(STATE_DIAGRAMS.find((d) => d.id === id)!, scenarios)).toEqual([]));
  }
  it("navigation: 시나리오가 버튼이 있는 모든 이동을 오가며 지난다", () => expect(navProblems()).toEqual([]));
});

describe("테스트 시나리오 문서", () => {
  it("tests/SCENARIOS.md가 지금의 상태도·시나리오와 같다", () => {
    const file = path.join(__dirname, "SCENARIOS.md");
    const want = renderScenarios(rows, NAV_SCENARIOS);
    if (process.env.UPDATE_SCENARIOS || !fs.existsSync(file)) fs.writeFileSync(file, want);
    expect(fs.readFileSync(file, "utf8"), "문서가 낡았습니다. UPDATE_SCENARIOS=1 npm test 로 다시 만드세요").toBe(want);
  });
  it("전이마다 시나리오가 하나 이상 있다", () => {
    for (const d of STATE_DIAGRAMS) {
      const mine = rows.filter((r) => r.machine === d.id);
      expect(mine.length, d.title).toBeGreaterThanOrEqual(Math.min(transitionsOf(d).length, 3));
    }
  });
});

describe("그림 배치", () => {
  for (const d of ALL_DIAGRAMS) it(`${d.title} [${d.id}]: 선이 남의 노드를 지나지 않고 이름표가 겹치지 않는다`, () => expect(layoutProblems(d)).toEqual([]));
});
