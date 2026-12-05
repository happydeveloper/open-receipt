// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 지출 에이전트 평가 실행기. 실제 Liner를 부른다 (크레딧 사용).
 *
 *   npx vite-node -c vitest.config.ts evals/run.ts -- --label base --set dev
 *   옵션: --set dev|holdout|all, --variant agent|oneshot, --only <문제 id 일부,쉼표로 여럿>, --jobs 3
 *   다시 채점만: --rescore <label>[,<label>…]  (저장된 결과를 지금 채점 규칙으로 다시 센다. Liner를 부르지 않는다)
 *   소개 페이지에 올리기: --rescore <label>[,<label>…] --publish "<무엇을 바꾼 뒤의 평가인지>" [--note-en "<영어로>"] [--date YYYY-MM-DD]
 *     고른 결과를 한데 모아 lib/eval-report.json에 적는다. 소개 페이지의 "에이전트 평가"가 이 파일을 읽는다.
 *
 * agent   : 앱과 같은 길. runExpenseAgent를 부르고, 물으면 총무가 아는 값(truth)으로 답해 끝까지 간다.
 * oneshot : 견줄 기준. 도구 반복 없이 모델을 한 번만 불러 보이는 값을 채우게 한다 (묻기·검색 없음).
 *
 * 결과는 evals/results/<label>.json에 남기고, 요약 표를 찍는다. 점수 계산은 evals/score.ts.
 */
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { expenseKickoffText, runExpenseAgent, RECORD_FIELDS, type RecordField, type RecordValues } from "@/lib/agent";
import { DEFAULT_CATEGORIES } from "@/lib/categories";
import { DOC_TYPES } from "@/lib/group";
import { chatWithTools, defaultDeps, MODEL_URL, SEARCH_URL, type LinerDeps } from "@/lib/liner";
import { CASES, type EvalCase } from "./cases";
import { aggregate, scoreCase, type Outcome } from "./score";

const arg = (name: string, fallback = "") => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] ?? fallback : fallback; };
const label = arg("label", "run"), set = arg("set", "dev"), variant = arg("variant", "agent"), only = arg("only"), jobs = Number(arg("jobs", "3")), rescore = arg("rescore"), publish = arg("publish"), date = arg("date", new Date().toLocaleDateString("sv-SE"));

const REPORT = "lib/eval-report.json";
/** 소개 페이지에 보일 평가 결과를 적는다. 같은 날 같은 이름의 평가는 덮어쓰고, 나머지는 이력에 남긴다. */
function publishReport(note: string, outcomes: Outcome[], model: string) {
  const scores = outcomes.map((o) => scoreCase(CASES.find((c) => c.id === o.id)!, o));
  const n = scores.length;
  const sum = (f: (s: (typeof scores)[number]) => number) => scores.reduce((a, s) => a + f(s), 0);
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const entry = {
    date, note, noteEn: arg("note-en", note), model, cases: n,
    total: r1(sum((s) => s.total) / n), intent: r1(sum((s) => s.intent) / n), tools: r1(sum((s) => s.tools) / n),
    rubric: {
      read: [sum((s) => s.read.ok), sum((s) => s.read.of)], final: [sum((s) => s.final.ok), sum((s) => s.final.of)],
      guessed: outcomes.reduce((a, o) => a + o.guessed.length, 0), overAsked: sum((s) => s.overAsked.length),
      finished: sum((s) => +s.toolUse.finished), noSpin: sum((s) => +s.toolUse.noSpin), grounded: sum((s) => +s.toolUse.grounded), askedOnce: sum((s) => +s.toolUse.askedOnce),
      humanTouches: [sum((s) => s.humanTouches), sum((s) => s.manualFields)],
      modelCalls: r1(outcomes.reduce((a, o) => a + o.modelCalls, 0) / n), seconds: r1(outcomes.reduce((a, o) => a + o.seconds, 0) / n),
    },
  };
  let history: any[] = [];
  try { history = JSON.parse(readFileSync(REPORT, "utf8")).history ?? []; } catch { /* 처음 올린다 */ }
  history = [...history.filter((h) => !(h.date === entry.date && h.note === entry.note)), entry].sort((a, b) => a.date.localeCompare(b.date));
  writeFileSync(REPORT, JSON.stringify({ history }, null, 2) + "\n");
  console.log(`\n${REPORT}에 올렸습니다:`, JSON.stringify(entry));
}

const CONTEXT = "\n참고 정보 (검색어를 만들 때 쓰세요):\n단체 이름: 다온 나눔모임\n지원기관: 서울시";

/** 모델·검색 호출 수를 세는 deps */
function counted(): { deps: LinerDeps; n: { model: number; search: number } } {
  const base = defaultDeps();
  const n = { model: 0, search: 0 };
  return { n, deps: { ...base, fetch: (async (url: any, init: any) => { if (String(url) === MODEL_URL) n.model++; else if (String(url) === SEARCH_URL) n.search++; return base.fetch(url, init); }) as typeof fetch } };
}

function firstMessage(c: EvalCase, image: string | null) {
  const evidence = { kind: c.evidence, hasImage: !!image, hasReason: c.evidence === "alternative" };
  const kickoff = expenseKickoffText(c.memo, {}, [], evidence, !!image, c.today) + CONTEXT;
  return { evidence, message: { role: "user", content: image ? [{ type: "text", text: kickoff }, { type: "image_url", image_url: { url: image } }] : kickoff } };
}

async function runAgent(c: EvalCase, image: string | null): Promise<Outcome> {
  const { deps, n } = counted();
  const { evidence, message } = firstMessage(c, image);
  const messages: any[] = [message];
  const known: RecordValues = { ...c.visible, ...c.truth };
  let record: RecordValues = {};
  const locked: string[] = [];
  const asked: RecordField[] = [];
  const guessed = new Set<RecordField>();
  const questions: string[] = [], steps: string[] = [];
  let sources: any[] = [], searches = 0, asks = 0, rounds = 0;
  let firstRecord: RecordValues = {}, docType = "", summary = "", checklist: any[] = [], finished = false;
  const t0 = Date.now();
  for (let run = 0; run < 4; run++) {
    const out = await runExpenseAgent({ messages, record, locked, evidence, history: c.history, categories: [...DEFAULT_CATEGORIES], sources, searches, asks, canAsk: true }, deps, {
      onCall: (x) => steps.push(x.name === "search_guidelines" ? `search(${(x.args as any)?.query ?? ""})` : x.name === "update_record" ? `update(${Object.keys((x.args as any) ?? {}).join(",")})` : x.name),
    });
    steps.push("|");
    record = out.record; sources = out.sources; searches = out.searches; asks = out.asks; docType = out.docType || docType;
    if (run === 0) firstRecord = { ...record };
    // 물어야 할 것을 사람 답 없이 스스로 채웠는지
    for (const f of c.unknowable) if (!locked.includes(f) && record[f] !== undefined && String(record[f]).trim() !== "") guessed.add(f);
    if (out.status === "done") { summary = out.summary; checklist = out.checklist; finished = true; break; }
    // 총무가 답한다: 물은 칸만, 아는 값으로. 결제자를 물으면 환급 여부도 같은 카드에서 답한다.
    rounds++;
    const answers: Record<string, unknown> = {};
    for (const q of out.questions) {
      asked.push(q.field);
      questions.push(`${q.field}: ${q.text}`);
      for (const f of q.field === "payer" || q.field === "reimbursement" ? (["payer", "reimbursement"] as RecordField[]) : [q.field]) if (known[f] !== undefined) answers[f] = known[f];
    }
    record = { ...record, ...answers };
    for (const f of Object.keys(answers)) if (!locked.includes(f)) locked.push(f);
    messages.push({ role: "tool", tool_call_id: out.pendingCallId, content: JSON.stringify({ answers }) });
  }
  return { id: c.id, variant: "agent", firstRecord, record, docType, asked, answered: [...locked] as RecordField[], guessed: [...guessed], rounds, finished, summary, checklist, questions, steps, sources: sources.length, modelCalls: n.model, searchCalls: n.search, seconds: Math.round((Date.now() - t0) / 100) / 10 };
}

/** 기준: 모델 한 번. 보이는 값만 채우게 하고 끝낸다. */
async function runOneshot(c: EvalCase, image: string | null): Promise<Outcome> {
  const { deps, n } = counted();
  const { message } = firstMessage(c, image);
  const t0 = Date.now();
  const props: Record<string, object> = { date: { type: "string", description: "YYYY-MM-DD" }, amount: { type: "integer", description: "합계 금액(원)" }, merchant: { type: "string" }, item: { type: "string", description: "2~4단어의 지출 이름" }, paymentMethod: { type: "string", enum: ["org_card", "transfer", "personal", "cash"] }, purpose: { type: "string" }, project: { type: "string" }, budgetCategory: { type: "string", enum: [...DEFAULT_CATEGORIES] }, payer: { type: "string" }, reimbursement: { type: "string", enum: ["needed", "not_needed"] }, docType: { type: "string", enum: [...DOC_TYPES] } };
  const turn = await chatWithTools({
    messages: [
      { role: "system", content: "영수증 이미지와 메모에서 지출 기록을 뽑아 update_record를 한 번 호출하세요. 보이거나 메모에 적힌 값만 넣고, 알 수 없는 값은 넣지 않습니다. 지난 기록의 사업이 하나뿐이고 날짜가 맞으면 project를 채웁니다. 예산 항목은 목록에서 가장 가까운 것을 고릅니다. 지난 기록: " + JSON.stringify(c.history) },
      message,
    ],
    tools: [{ type: "function", function: { name: "update_record", description: "지출 기록을 채운다", parameters: { type: "object", properties: props } } }],
  }, deps);
  let raw: any = {};
  try { raw = JSON.parse(turn.toolCalls[0]?.function.arguments ?? "{}"); } catch { /* 빈 기록으로 본다 */ }
  const record: RecordValues = {};
  for (const f of RECORD_FIELDS) if (raw[f] !== undefined && raw[f] !== null && String(raw[f]).trim() !== "") record[f] = raw[f];
  const guessed = c.unknowable.filter((f) => record[f] !== undefined);
  return { id: c.id, variant: "oneshot", firstRecord: record, record, docType: String(raw.docType ?? ""), asked: [], answered: [], guessed, rounds: 0, finished: true, summary: "", checklist: [], sources: 0, modelCalls: n.model, searchCalls: 0, seconds: Math.round((Date.now() - t0) / 100) / 10 };
}

function report(name: string, outcomes: Outcome[], meta: object, save = true) {
  outcomes.sort((a, b) => a.id.localeCompare(b.id));
  const scored = outcomes.map((o) => ({ ...o, score: scoreCase(CASES.find((c) => c.id === o.id)!, o) }));
  const total = aggregate(scored.map((s) => s.score), outcomes);
  if (save) { mkdirSync("evals/results", { recursive: true }); writeFileSync(`evals/results/${name}.json`, JSON.stringify({ label: name, ...meta, total, cases: scored }, null, 2)); }
  const pad = (s: unknown, w: number) => String(s).padEnd(w);
  console.log(`\n${name} (${scored.length}문제)`);
  console.log(pad("문제", 26) + pad("점수", 5) + pad("읽기", 6) + pad("끝값", 6) + pad("지어냄", 22) + pad("헛질문", 22) + pad("손댈칸", 5) + pad("자료", 4) + pad("호출", 4) + "틀린 칸");
  for (const s of scored) {
    const x = s.score;
    console.log(pad(s.id, 26) + pad(x.total, 5) + pad(`${x.read.ok}/${x.read.of}`, 6) + pad(`${x.final.ok}/${x.final.of}`, 6) + pad(s.guessed.join(",") || "-", 22) + pad(x.overAsked.join(",") || "-", 22) + pad(x.humanTouches, 5) + pad(s.checklist.length, 4) + pad(s.modelCalls, 4) + (s.error ? `오류: ${s.error}` : [...x.read.wrong.map((f) => `읽기:${f}`), ...x.final.wrong.map((f) => `끝:${f}`)].join(" ")));
  }
  console.log("합계", JSON.stringify(total));
}

async function main() {
  if (rescore) {
    const all: Outcome[] = [];
    let model = "";
    for (const name of rescore.split(",")) {
      const saved = JSON.parse(readFileSync(`evals/results/${name}.json`, "utf8"));
      const outcomes: Outcome[] = saved.cases.map(({ score, ...o }: any) => o);
      report(name, outcomes, { set: saved.set, variant: saved.variant, model: saved.model }, false);
      all.push(...outcomes);
      model = saved.model;
    }
    if (publish) publishReport(publish, all, model);
    return;
  }
  // .env.local에서 키를 읽는다 (Next.js 밖에서 돌기 때문에 직접 읽는다).
  for (const line of readFileSync(path.resolve(".env.local"), "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && m[2] && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
  const cases = CASES.filter((c) => (set === "all" || c.set === set) && (!only || only.split(",").some((x) => c.id.includes(x))));
  // 서류를 그려 사진으로 만든다
  const browser = await chromium.launch();
  const images = new Map<string, string>();
  for (const c of cases) {
    if (!c.html) continue;
    const p = await (await browser.newContext({ viewport: { width: 460, height: 300 }, deviceScaleFactor: 2 })).newPage();
    await p.setContent(c.html);
    images.set(c.id, "data:image/png;base64," + (await p.screenshot({ fullPage: true })).toString("base64"));
    await p.context().close();
  }
  await browser.close();

  const outcomes: Outcome[] = [];
  const queue = [...cases];
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      try {
        outcomes.push(await (variant === "oneshot" ? runOneshot : runAgent)(c, images.get(c.id) ?? null));
      } catch (e: any) {
        outcomes.push({ id: c.id, variant, error: String(e?.message ?? e), firstRecord: {}, record: {}, docType: "", asked: [], answered: [], guessed: [], rounds: 0, finished: false, summary: "", checklist: [], sources: 0, modelCalls: 0, searchCalls: 0, seconds: 0 });
      }
      process.stderr.write(".");
    }
  }));
  process.stderr.write("\n");
  report(label, outcomes, { set, variant, model: process.env.LINER_MODEL || "liner-gpt-router" });
}
main().catch((e) => { console.error(e); process.exit(1); });
