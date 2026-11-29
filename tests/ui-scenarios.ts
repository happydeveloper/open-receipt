/**
 * 브라우저로 확인하는 시나리오의 목록. 실제 조작은 e2e/system.spec.ts가 하고,
 * 여기에는 "어떤 길을 지나는지"만 적는다. 단위 테스트가 이 목록이 그림의 모든 선을 지나는지 확인한다.
 * (브라우저 테스트와 단위 테스트가 함께 읽는 파일이라 테스트 도구를 import하지 않는다.)
 */
import { NAVIGATION } from "@/lib/system-map";

export interface PathScenario {
  id: string;
  title: string;
  /** 지나가는 전이 id를 순서대로 */
  path: string[];
}

export const UI_SCENARIOS: Record<string, PathScenario[]> = {
  "add-flow": [
    { id: "add-flow/P01", title: "영수증을 올리고, 에이전트의 질문에 답하고, 확정한다", path: ["add-open:open", "add-next:next", "add-prev:prev", "add-next:next", "add-run:run", "add-ask:asked", "add-answer:answer", "add-done:finished", "add-confirm:confirm", "add-leave:leave"] },
    { id: "add-flow/P02", title: "에이전트가 거듭 실패해도 직접 입력으로 저장하고, 하나 더 추가한다", path: ["add-open:open", "add-next:next", "add-run:run", "add-fail:errored", "add-retry:retry", "add-fail:errored", "add-fail-manual:manual", "add-confirm-manual:confirm", "add-more:more"] },
    { id: "add-flow/P03", title: "영수증 없이 맡기고, 증빙 묶음에서 고쳤다가 돌아와 확정한다", path: ["add-open:open", "add-alt:no_receipt", "add-alt-run:run", "add-done:finished", "add-fix:fix", "add-back:back", "add-confirm:confirm", "add-leave:leave"] },
    { id: "add-flow/P04", title: "영수증 없이 처음부터 직접 입력한다", path: ["add-open:open", "add-alt:no_receipt", "add-alt-manual:manual", "add-confirm-manual:confirm", "add-leave:leave"] },
    { id: "add-flow/P06", title: "저장한 뒤 거래명세서를 붙인다", path: ["add-open:open", "add-alt:no_receipt", "add-alt-manual:manual", "add-confirm-manual:confirm", "add-attach:attach", "add-attached:attached"] },
    { id: "add-flow/P07", title: "자료 붙이기를 열었다가 그만둔다", path: ["add-open:open", "add-alt:no_receipt", "add-alt-manual:manual", "add-confirm-manual:confirm", "add-attach:attach", "add-attached:cancel"] },
    { id: "add-flow/P05", title: "에이전트가 묻는 중에 직접 입력으로 넘어간다", path: ["add-open:open", "add-next:next", "add-run:run", "add-ask:asked", "add-ask-manual:manual", "add-confirm-manual:confirm", "add-leave:leave"] },
  ],
  "bulk-item": [
    { id: "bulk-item/P01", title: "사진을 맡겨 초안으로 정리하고 목록으로 돌아간다", path: ["bulk-pick:pick", "bulk-run:run", "bulk-ok:finished", "bulk-leave:leave"] },
    { id: "bulk-item/P02", title: "실패한 사진을 다시 맡겨 정리한다", path: ["bulk-pick:pick", "bulk-run:run", "bulk-fail:errored", "bulk-retry:run", "bulk-ok:finished", "bulk-leave:leave"] },
    { id: "bulk-item/P03", title: "맡기기 전에 사진을 뺀다", path: ["bulk-pick:pick", "bulk-remove:remove"] },
  ],
};

/** 화면 이동 시나리오. 선 id를 순서대로 적고, 되돌아가는 걸음은 뒤에 ":back"을 붙인다. */
export const NAV_SCENARIOS: PathScenario[] = [
  { id: "navigation/P01", title: "소개 페이지에서 앱으로 들어가 데모로 시작한다", path: ["nav-open", "nav-first", "nav-start"] },
  { id: "navigation/P02", title: "소개 페이지에서 개발자 안내와 사용 안내로 간다", path: ["nav-dev", "nav-guide"] },
  { id: "navigation/P03", title: "기록이 있는 기기는 다시 열면 바로 목록이다", path: ["nav-first", "nav-start", "nav-has"] },
  { id: "navigation/P04", title: "목록에서 모든 화면을 오간다", path: ["nav-first", "nav-start", "nav-settings", "nav-settings:back", "nav-detail", "nav-detail:back", "nav-report", "nav-report:back", "nav-bulk", "nav-bulk:back", "nav-add", "nav-add:back", "nav-review", "nav-review:back"] },
  { id: "navigation/P05", title: "상세에서 고쳐 저장하고, 검토를 거쳐 보고서를 공유한다", path: ["nav-first", "nav-start", "nav-detail", "nav-edit", "nav-saved", "nav-review-report", "nav-review-report:back", "nav-review-report", "nav-share"] },
  { id: "navigation/P06", title: "설정에서 소개를 다시 보고, 개발자 안내로 간다", path: ["nav-first", "nav-start", "nav-settings", "nav-intro-again", "nav-start", "nav-settings", "nav-settings-dev"] },
  { id: "navigation/P07", title: "설정에서 단체 공간을 만들고, 다른 기기가 초대 링크로 참여한다", path: ["nav-first", "nav-start", "nav-settings", "nav-space", "nav-invite", "nav-join"] },
  { id: "navigation/P08", title: "검토에서 마감 점검을, 지출 추가에서 에이전트를 부른다", path: ["nav-first", "nav-start", "nav-review", "nav-close", "nav-review:back", "nav-add", "nav-agent"] },
];

export interface NavStep { id: string; back: boolean; from: string; to: string; action: string; label: string }
const kindOf = (id: string) => NAVIGATION.nodes.find((x) => x.id === id)?.kind;
const labelOf = (id: string) => NAVIGATION.nodes.find((x) => x.id === id)?.label ?? id;
/** 시나리오의 한 걸음을 풀어 쓴다. 그림에 없으면 null. */
export function navStep(step: string): NavStep | null {
  const [id, dir] = step.split(":");
  const e = NAVIGATION.edges.find((x) => x.id === id);
  if (!e) return null;
  const back = dir === "back";
  if (back && !e.back) return null;
  return { id, back, from: back ? e.to : e.from, to: back ? e.from : e.to, action: (back ? e.back : e.action) ?? "", label: e.label ?? "" };
}
/** 브라우저 테스트가 지나야 하는 걸음: 버튼(또는 주소 열기)이 있는 모든 이동과 그 되돌아가기. */
export function requiredNavSteps(): string[] {
  return NAVIGATION.edges.flatMap((e) => [...(e.action ? [e.id] : []), ...(e.back ? [`${e.id}:back`] : [])]);
}
export function navProblems(): string[] {
  const out: string[] = [];
  const used = new Set<string>();
  for (const s of NAV_SCENARIOS) {
    let at = "";
    for (const step of s.path) {
      const x = navStep(step);
      if (!x) { out.push(`${s.id}: 그림에 없는 걸음 ${step}`); continue; }
      used.add(step);
      // 주소를 여는 걸음(소개 페이지, 첫 화면 고르기)은 어디서든 시작할 수 있다.
      const opensUrl = x.from === "entry" || x.from === "landing";
      if (at && !opensUrl && x.from !== at) out.push(`${s.id}: ${step}는 ${labelOf(at)}에서 이어지지 않습니다`);
      // API를 부르는 걸음은 화면을 떠나지 않는다.
      at = kindOf(x.to) === "api" ? x.from : x.to;
    }
  }
  for (const step of requiredNavSteps()) if (!used.has(step)) out.push(`어느 시나리오도 지나지 않는 이동: ${step}`);
  return out;
}
export function describeNav(path: string[]): string {
  return path.map((step, i) => {
    const x = navStep(step);
    if (!x) return `?${step}`;
    return `${i === 0 ? labelOf(x.from) + " " : ""}—${x.action || x.label}→ ${labelOf(x.to)}`;
  }).join(" ");
}
