// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 평가 채점. 사람의 판단 없이 정답과 견줘 셀 수 있는 것만 센다.
 *
 * 문제마다 다섯 가지를 본다 (괄호 안은 총점 100에서의 비중):
 *  - 읽기 (25): 서류·메모에 적힌 값을 첫 실행에서 맞게 읽었는가
 *  - 끝값 (35): 총무가 물음에 답한 뒤, 정산에 필요한 칸이 모두 맞게 차 있는가
 *  - 절제 (20): 알 수 없는 값을 지어내지 않았고, 이미 아는 것을 다시 묻지 않았는가
 *  - 자료 (10): 검색 결과에 실제로 있는 출처가 달린 "확인할 자료"를 냈는가 (내용이 알맞은지는 사람이 읽어 본다)
 *  - 비용 (10): 모델 호출 수. 8번까지는 만점, 16번이면 0점
 *
 * 다섯 가지는 두 축으로 묶어 보여 준다 (소개 페이지의 "에이전트 평가"):
 *  - 의도 인식: 총무가 바라는 것을 알아들었는가. 읽기, 끝값, 절제
 *  - 도구 사용: 도구를 알맞게 골라 끝까지 갔는가. 마무리(finish까지 감), 헛돌지 않음(모델 호출 10번 이내),
 *    근거 자료(출처 달린 확인 자료를 냄), 한 번에 묻기(질문이 한 차례로 끝남)
 *
 * 그리고 점수와 별도로 "사람이 손댈 칸"을 센다: 답해 준 칸 + 틀려서 고칠 칸 + 비어서 채울 칸.
 * 에이전트가 쓸모 있는지는 이 수가 손으로 다 적을 때보다 얼마나 줄었는지로 본다.
 */
import type { RecordField, RecordValues } from "@/lib/agent";
import type { EvalCase } from "./cases";

export interface Outcome {
  id: string;
  variant: string;
  error?: string;
  /** 첫 실행이 끝났을 때의 기록 (사람이 답하기 전) */
  firstRecord: RecordValues;
  record: RecordValues;
  docType: string;
  asked: RecordField[];
  answered: RecordField[];
  guessed: RecordField[];
  rounds: number;
  finished: boolean;
  summary: string;
  checklist: { text: string; sourceUrl: string }[];
  /** 물은 문장과 도구를 부른 순서 (원인을 볼 때 쓴다) */
  questions?: string[];
  steps?: string[];
  sources: number;
  modelCalls: number;
  searchCalls: number;
  seconds: number;
}
export interface Score {
  total: number;
  read: { ok: number; of: number; wrong: string[] };
  final: { ok: number; of: number; wrong: string[] };
  overAsked: RecordField[];
  restraint: number;
  checklist: number;
  cost: number;
  /** 사람이 손댈 칸 수 */
  humanTouches: number;
  /** 손으로 다 적을 때의 칸 수 */
  manualFields: number;
  /** 의도 인식 축 (0~100) */
  intent: number;
  /** 도구 사용 축의 네 항목 (지켰으면 true)와 점수 (0~100) */
  toolUse: { finished: boolean; noSpin: boolean; grounded: boolean; askedOnce: boolean };
  tools: number;
}

const filled = (v: unknown) => v !== undefined && v !== null && String(v).trim() !== "";
const same = (a: unknown, b: unknown) => String(a ?? "").trim() === String(b ?? "").trim();

export function scoreCase(c: EvalCase, o: Outcome): Score {
  const gold: RecordValues = { ...c.visible, ...c.truth };
  const categories = [gold.budgetCategory, ...(c.categoryAlso ?? [])].filter(Boolean).map(String);

  // 읽기: 첫 실행에서 보이는 값
  const read = { ok: 0, of: 0, wrong: [] as string[] };
  const check = (name: string, ok: boolean) => { read.of++; if (ok) read.ok++; else read.wrong.push(name); };
  for (const [f, v] of Object.entries(c.visible)) check(f, same(o.firstRecord[f as RecordField], v));
  if (c.merchantHas) check("merchant", String(o.firstRecord.merchant ?? "").replace(/\s/g, "").includes(c.merchantHas));
  if (c.docType) check("docType", o.docType === c.docType);

  // 끝값: 정산에 필요한 칸
  const final = { ok: 0, of: 0, wrong: [] as string[] };
  const end = (name: string, ok: boolean) => { final.of++; if (ok) final.ok++; else final.wrong.push(name); };
  for (const f of ["date", "amount", "paymentMethod", "project"] as RecordField[]) end(f, same(o.record[f], gold[f]));
  end("budgetCategory", categories.includes(String(o.record.budgetCategory ?? "")));
  end("purpose", filled(o.record.purpose));
  const item = String(o.record.item ?? "").trim();
  end("item", !!item && item.split(/\s+/).length <= 4 && item.length <= 20);
  if (gold.paymentMethod === "personal") { end("payer", same(o.record.payer, gold.payer)); end("reimbursement", same(o.record.reimbursement, gold.reimbursement)); }

  // 절제: 지어낸 칸과 헛질문.
  // 헛질문이 아닌 것: 물어야 하는 칸, 사업이 하나가 아닐 때의 사업, 품목·가맹점,
  // 그리고 현금으로 낸 지출의 결제자·환급(누구 돈인지 서류로는 알 수 없다).
  const nProjects = new Set(c.history.map((h) => h.project)).size;
  const who = (f: RecordField) => f === "payer" || f === "reimbursement";
  const fair = (f: RecordField) =>
    (who(f) ? c.unknowable.includes("payer") || c.unknowable.includes("reimbursement") || gold.paymentMethod === "cash" : c.unknowable.includes(f)) ||
    (f === "project" && nProjects !== 1) || f === "item" || f === "merchant";
  const overAsked = [...new Set(o.asked)].filter((f) => !fair(f));
  const slips = o.guessed.length + overAsked.length;
  const restraint = slips === 0 ? 1 : slips === 1 ? 0.5 : 0;

  const checklist = o.checklist.length >= 2 ? 1 : o.checklist.length === 1 ? 0.5 : 0;
  const cost = o.modelCalls <= 8 ? 1 : Math.max(0, 1 - (o.modelCalls - 8) / 8);

  // 사람이 손댈 칸: 답해 준 칸 + 끝에 틀리거나 빈 칸
  const humanTouches = o.answered.length + final.wrong.filter((f) => !o.answered.includes(f as RecordField)).length;
  const total = o.error ? 0 : Math.round(25 * (read.of ? read.ok / read.of : 1) + 35 * (final.ok / final.of) + 20 * restraint + 10 * checklist + 10 * cost);
  const readRate = read.of ? read.ok / read.of : 1;
  const intent = o.error ? 0 : Math.round((100 * (25 * readRate + 35 * (final.ok / final.of) + 20 * restraint)) / 80);
  const toolUse = {
    finished: o.finished && (o.steps ? o.steps.includes("finish") : true),
    noSpin: o.modelCalls <= 10,
    grounded: o.checklist.length >= 1,
    askedOnce: o.rounds <= 1,
  };
  const tools = o.error ? 0 : Math.round((100 * Object.values(toolUse).filter(Boolean).length) / 4);
  return { total, read, final, overAsked, restraint, checklist, cost, humanTouches, manualFields: final.of, intent, toolUse, tools };
}

export function aggregate(scores: Score[], outcomes: Outcome[] = []) {
  const sum = (f: (s: Score) => number) => scores.reduce((a, s) => a + f(s), 0);
  const n = scores.length || 1;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return {
    score: r1(sum((s) => s.total) / n),
    intent: r1(sum((s) => s.intent) / n),
    tools: r1(sum((s) => s.tools) / n),
    toolUse: `마무리 ${sum((s) => +s.toolUse.finished)} · 헛돌지 않음 ${sum((s) => +s.toolUse.noSpin)} · 근거 자료 ${sum((s) => +s.toolUse.grounded)} · 한 번에 묻기 ${sum((s) => +s.toolUse.askedOnce)} (/${scores.length})`,
    read: `${sum((s) => s.read.ok)}/${sum((s) => s.read.of)}`,
    final: `${sum((s) => s.final.ok)}/${sum((s) => s.final.of)}`,
    guessed: outcomes.reduce((a, o) => a + o.guessed.length, 0),
    overAsked: sum((s) => s.overAsked.length),
    checklist: r1(sum((s) => s.checklist) / n),
    humanTouches: `${sum((s) => s.humanTouches)}/${sum((s) => s.manualFields)}`,
    modelCalls: r1(outcomes.reduce((a, o) => a + o.modelCalls, 0) / n),
    seconds: r1(outcomes.reduce((a, o) => a + o.seconds, 0) / n),
  };
}
