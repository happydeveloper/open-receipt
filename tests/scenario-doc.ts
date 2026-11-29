/** 테스트 시나리오 문서(tests/SCENARIOS.md)를 상태도와 시나리오 목록에서 만든다. */
import { JOB_FLOW, NAVIGATION, STATE_DIAGRAMS, toMermaid, transitionsOf, statesOf, type Diagram } from "@/lib/system-map";
import type { Row } from "./helpers/machine";
import { describeNav, requiredNavSteps, UI_SCENARIOS, type PathScenario } from "./ui-scenarios";

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const SHAPE: Record<string, [string, string]> = { event: ["([", "])"], method: ["[", "]"], return: ["[[", "]]"], message: [">", "]"], screen: ["[", "]"], api: ["[/", "/]"], process: ["{{", "}}"], data: ["[(", ")]"] };

/** 잡플로우와 화면 이동은 Mermaid 흐름도로 그린다. */
function toFlowchart(d: Diagram): string {
  const name = (id: string) => id.replace(/[^A-Za-z0-9_]/g, "_");
  const node = (id: string) => {
    const x = d.nodes.find((y) => y.id === id)!;
    const [a, b] = SHAPE[x.kind] ?? ["[", "]"];
    return `${name(id)}${a}"${x.label}"${b}`;
  };
  const lines = [d.lanes ? "flowchart TB" : "flowchart LR"];
  if (d.lanes) {
    d.lanes.forEach((lane, i) => {
      lines.push(`  subgraph L${i}["${lane}"]`);
      for (const x of d.nodes.filter((y) => y.col === i)) lines.push(`    ${node(x.id)}`);
      lines.push("  end");
    });
  } else for (const x of d.nodes) lines.push(`  ${node(x.id)}`);
  for (const e of d.edges) lines.push(`  ${name(e.from)} ${e.back ? "<" : ""}${e.dashed ? "-.->" : "-->"}${e.label ? `|"${e.label}"|` : ""} ${name(e.to)}`);
  return lines.join("\n");
}

export function renderScenarios(rows: Row[], nav: PathScenario[]): string {
  const out: string[] = [];
  const total = rows.length + nav.length;
  out.push(
    "# 테스트 시나리오",
    "",
    "> 이 문서는 `lib/system-map.ts`의 구조도와 테스트가 등록한 시나리오에서 자동으로 만들어집니다.",
    "> 직접 고치지 말고 `UPDATE_SCENARIOS=1 npm test`로 다시 만드세요. 코드와 어긋나면 `npm test`가 실패합니다.",
    "",
    "객체마다 상태도를 먼저 그리고, 그 아래에 이벤트별 시나리오를 적었습니다.",
    "",
    "- **전이**: 이 상태에서 이 이벤트가 일어나면 저 상태가 된다.",
    "- **유지**: 이 상태에서 이 이벤트가 일어나도 상태가 바뀌지 않는다 (그림에 선이 없는 칸).",
    "- **경로**: 한 번의 실행이나 한 번의 사용이 지나가는 길 전체.",
    "- **경계**: 상태도 밖의 경계 사례와 무작위 이벤트 검사.",
    "",
    `시나리오는 모두 ${total}개입니다. 같은 그림을 [개발자 안내](../app/developers/page.tsx) 페이지에서 볼 수 있습니다.`,
    "",
    "| 객체 | 상태 | 전이 | 시나리오 | 확인하는 곳 |",
    "| --- | ---: | ---: | ---: | --- |",
  );
  for (const d of STATE_DIAGRAMS) {
    const mine = rows.filter((r) => r.machine === d.id);
    out.push(`| [${d.title}](#${d.id}) | ${statesOf(d).length} | ${transitionsOf(d).length} | ${mine.length} | ${UI_SCENARIOS[d.id] ? "`e2e/system.spec.ts` (브라우저)" : "`tests/machines.test.ts`"} |`);
  }
  out.push(`| [화면 이동](#navigation) | ${NAVIGATION.nodes.filter((x) => x.kind === "screen").length} | ${requiredNavSteps().length} | ${nav.length} | \`e2e/system.spec.ts\` (브라우저) |`, "");

  out.push("## 실행", "", "```bash", "npm test                 # 단위 테스트: 상태도와 실제 코드 견주기", "npm run test:e2e         # 브라우저 테스트: 화면 상태도와 화면 이동", "npm run test:repeat      # 단위 테스트를 여러 번 되풀이해 흔들리는 테스트가 없는지 확인", "```", "");

  for (const d of STATE_DIAGRAMS) {
    const mine = rows.filter((r) => r.machine === d.id);
    out.push(`<a id="${d.id}"></a>`, "", `## ${d.title}`, "", d.summary, "", `코드: \`${d.source}\``, "", "```mermaid", toMermaid(d), "```", "");
    const table = mine.filter((r) => r.kind === "전이" || r.kind === "유지");
    if (table.length) {
      out.push("| ID | 종류 | 시작 상태 | 이벤트 | 기대 상태 |", "| --- | --- | --- | --- | --- |");
      for (const r of table) out.push(`| \`${r.id}\` | ${r.kind} | ${cell(r.from)} | ${cell(r.event)} | ${cell(r.to)} |`);
      out.push("");
    }
    const others = mine.filter((r) => r.kind === "경로" || r.kind === "경계");
    if (others.length) {
      out.push("| ID | 종류 | 시나리오 |", "| --- | --- | --- |");
      for (const r of others) out.push(`| \`${r.id}\` | ${r.kind} | ${cell(r.event)} |`);
      out.push("");
    }
  }

  out.push('<a id="navigation"></a>', "", `## ${NAVIGATION.title} (화면 이동)`, "", NAVIGATION.summary, "", "```mermaid", toFlowchart(NAVIGATION), "```", "", "| ID | 시나리오 | 지나는 길 |", "| --- | --- | --- |");
  for (const s of nav) out.push(`| \`${s.id}\` | ${cell(s.title)} | ${cell(describeNav(s.path))} |`);
  out.push("", `## ${JOB_FLOW.title} (잡플로우)`, "", JOB_FLOW.summary, "", "```mermaid", toFlowchart(JOB_FLOW), "```", "", "잡플로우 전체는 `e2e/demo.spec.ts`의 시연 시나리오(영수증 → 에이전트 → 확정 → 승인 → 마감 점검 → 결산보고서)가 한 번에 지납니다.", "");
  return out.join("\n");
}
