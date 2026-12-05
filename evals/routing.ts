// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 라우팅 우선순위(cost·balanced·quality)에 따라 어느 모델이 답하고 얼마가 드는지 잰다. 실제 Liner를 부른다 (크레딧 사용).
 *
 *   npm run eval:routing                       # 세 우선순위 × 네 가지 일, 한 번씩
 *   npm run eval:routing -- --only close,return --strategies cost,balanced --repeat 2
 *
 * 재는 일: 마감 점검(close), 되돌림 근거(return), 같은 거래 찾기(group), 사진 없는 지출(expense: 대체 증빙과 메모).
 * 사진이 든 지출은 우선순위와 상관없이 정해진 모델이 답하므로(Liner 문서) 여기서 견주지 않는다. evals/run.ts가 잰다.
 * 결과는 evals/results/routing-<label>.json에 남는다. 품질은 여기서 채점하지 않고, 결과물의 크기(요청 문안 수, 근거 수, 묶음 수)만 함께 적는다.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expenseKickoffText, runCloseAgent, runExpenseAgent, runGroupAgent, runReturnAgent } from "@/lib/agent";
import { defaultDeps, ROUTINGS, type LinerDeps, type LinerTask, type LinerUsage, type Routing } from "@/lib/liner";
import { seedExpenses } from "@/lib/seed";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };

/** 사용량을 모으는 deps */
function metered(task: LinerTask, routing: Routing) {
  const calls: LinerUsage[] = [];
  const deps: LinerDeps = { ...defaultDeps(task), routing, onUsage: (u) => calls.push(u) };
  return { deps, calls };
}
/**
 * 100만 토큰당 값(달러): 입력, 출력, 캐시된 입력. Liner 요금표(2026-12-05에 읽음)에서 옮겼다.
 * 응답에 청구 금액(usage.cost)이 오지 않아 이 표로 어림한다. 캐시에 쓰는 값과 긴 글 할증은 넣지 않았다.
 */
const PRICE: Record<string, [number, number, number]> = {
  "gpt-6-luna": [0.1, 0.5, 0.01], "gpt-6.1-terra": [1, 5, 0.05], "gpt-6.2-sol": [2, 10, 0.1], "gpt-6-sol": [2, 10, 0.2], "gpt-6.2-astra": [8, 40, 0.4],
};
const estimate = (c: LinerUsage) => { const p = PRICE[c.model]; return p ? ((c.promptTokens - c.cachedTokens) * p[0] + c.completionTokens * p[1] + c.cachedTokens * p[2]) / 1e6 : null; };
function sum(calls: LinerUsage[]) {
  const models: Record<string, number> = {};
  for (const c of calls) models[c.model || "?"] = (models[c.model || "?"] ?? 0) + 1;
  return {
    calls: calls.length, models,
    prompt: calls.reduce((a, c) => a + c.promptTokens, 0), cached: calls.reduce((a, c) => a + c.cachedTokens, 0), completion: calls.reduce((a, c) => a + c.completionTokens, 0),
    cost: calls.some((c) => c.cost !== null) ? Number(calls.reduce((a, c) => a + (c.cost ?? 0), 0).toFixed(6)) : null,
    /** 요금표로 어림한 값(달러). 값을 모르는 모델이 섞였으면 null */
    estimate: calls.every((c) => estimate(c) !== null) ? Number(calls.reduce((a, c) => a + (estimate(c) ?? 0), 0).toFixed(6)) : null,
  };
}

/** --show를 주면 결과물 전체를 찍는다 (품질은 사람이 읽어 본다) */
const show = (v: unknown) => { if (process.argv.includes("--show")) console.log(JSON.stringify(v, null, 1)); };

const TASKS: Record<LinerTask, (deps: LinerDeps) => Promise<string>> = {
  close: async (deps) => {
    const out = await runCloseAgent({ project: "자원봉사자 워크숍", records: seedExpenses() }, deps);
    show(out);
    return `요청 문안 ${out.requests.length}건, 브리핑 ${out.briefing.length}자`;
  },
  return: async (deps) => {
    const record = { date: "2026-11-18", item: "행사 다과", amount: 46400, payment: "개인 선결제", purpose: "워크숍 참가자 다과", budgetCategory: "식비·다과비", evidence: "간이영수증" };
    const out = await runReturnAgent({ reason: "3만원이 넘는데 간이영수증만 있습니다. 카드전표나 세금계산서를 붙여 주세요.", record, context: ["지원기관: 서울시"] }, deps);
    show({ grounds: out.grounds, sources: out.sources.map((x) => x.url) });
    return `근거 ${out.grounds.length}건, 출처 ${out.sources.length}건`;
  },
  group: async (deps) => {
    const documents = [
      { id: "a", date: "2026-11-18", amount: 26400, merchant: "○○마트 워크숍점", docType: "카드영수증", item: "간식" },
      { id: "b", date: "2026-11-18", amount: 26400, merchant: "(주)오오마트", docType: "거래명세서", item: "과자 모둠 세트 외" },
      { id: "c", date: "2026-11-19", amount: 26400, merchant: "오오마트 온라인", docType: "주문내역", item: "과자·음료" },
      { id: "d", date: "2026-11-19", amount: 12500, merchant: "가상택시", docType: "카드영수증", item: "교통비" },
    ];
    const out = await runGroupAgent({ documents } as any, deps);
    show(out);
    return `묶음 ${out.groups.length}개 (${out.groups.map((g) => g.ids.join("+")).join(", ") || "없음"})`;
  },
  expense: async (deps) => {
    const evidence = { kind: "alternative" as const, hasImage: false, hasReason: true };
    const memo = "11월 20일 강사 교통비 12,500원 계좌이체로 드림. 영수증 없음, 이체확인증 나중에 붙일 예정";
    const out = await runExpenseAgent({ messages: [{ role: "user", content: expenseKickoffText(memo, {}, [], evidence, false, "2026-12-05") }], record: {}, lockedFields: [], evidence, tools: [] } as any, deps);
    const r: any = (out as any).record ?? {};
    return `일자 ${r.date ?? "-"}, 금액 ${r.amount ?? "-"}, 결제 ${r.paymentMethod ?? "-"}, 끝남 ${(out as any).status ?? "-"}`;
  },
};

async function main() {
  for (const line of readFileSync(path.resolve(".env.local"), "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && m[2] && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
  const only = (arg("only")?.split(",") ?? Object.keys(TASKS)) as LinerTask[];
  const strategies = (arg("strategies")?.split(",") ?? ROUTINGS) as Routing[];
  const repeat = Number(arg("repeat") ?? 1);
  const label = arg("label") ?? new Date().toISOString().slice(0, 10);
  const rows: any[] = [];
  for (const task of only) {
    for (const routing of strategies) {
      for (let i = 0; i < repeat; i++) {
        const { deps, calls } = metered(task, routing);
        const started = Date.now();
        let outcome = "", error = "";
        try { outcome = await TASKS[task](deps); } catch (e: any) { error = String(e?.message ?? e); }
        const row = { task, routing, run: i + 1, seconds: Number(((Date.now() - started) / 1000).toFixed(1)), ...sum(calls), outcome, error };
        rows.push(row);
        console.log(`${task.padEnd(8)} ${routing.padEnd(9)} ${String(row.seconds).padStart(5)}s  호출 ${row.calls}  ${JSON.stringify(row.models)}  입력 ${row.prompt}(캐시 ${row.cached}) 출력 ${row.completion}  어림 ${row.estimate ?? "?"}달러  ${outcome}${error ? `  오류: ${error}` : ""}`);
      }
    }
  }
  mkdirSync("evals/results", { recursive: true });
  writeFileSync(`evals/results/routing-${label}.json`, JSON.stringify({ label, model: defaultDeps().model, rows }, null, 2) + "\n");
  console.log(`\nevals/results/routing-${label}.json에 남겼습니다.`);
}
void main();
