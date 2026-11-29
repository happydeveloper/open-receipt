/**
 * 상태도(lib/system-map.ts)를 실제 코드와 견주는 테스트 틀.
 *
 * 두 가지 방식이 있다.
 * - checkMachine: 전이마다 "이 상태에서 이 이벤트를 일으키면 저 상태가 된다"를 확인하고,
 *   그림에 없는 (상태, 이벤트)는 상태가 바뀌지 않는지 확인한다. 마지막에 무작위로 이벤트를 던져
 *   구현이 그림에 없는 전이를 하지 않는지도 본다.
 * - checkPaths: 한 번의 실행이 여러 상태를 거치는 경우(동기화, 에이전트 실행), 시나리오를 돌려
 *   실제로 지나간 길이 그림 위의 길과 같은지 확인한다.
 *
 * 두 방식 모두 빠진 칸이 있으면 실패한다: 그림의 모든 전이와 모든 (상태, 이벤트) 칸에 시나리오가 있어야 한다.
 */
import { describe, expect, it } from "vitest";
import { diagram, eventsOf, nodeLabel, statesOf, transitionsOf, type Diagram, type Transition } from "@/lib/system-map";

export interface Case<T> {
  given: () => T | Promise<T>;
  when: (t: T) => T | Promise<T>;
  /** 상태 말고 더 확인할 것 */
  then?: (before: T, after: T) => void | Promise<void>;
}
export interface Ignored<T> extends Case<T> {
  state: string;
  event: string;
  /** 무슨 일을 했는데 왜 그대로인지 */
  label: string;
}
export interface Walk<T> {
  start: () => T | Promise<T>;
  events: Record<string, (t: T) => T | Promise<T>>;
  steps?: number;
  seeds?: number[];
}
export interface Adapter<T> {
  stateOf: (t: T) => string | Promise<string>;
  /** 전이 id → 그 전이를 실제 코드로 일으키는 방법 */
  cases: Record<string, Case<T>>;
  /** 상태가 바뀌지 않아야 하는 (상태, 이벤트) */
  ignored: Ignored<T>[];
  /** 일어날 수 없는 칸: "상태:이벤트" → 이유 */
  impossible?: Record<string, string>;
  walk?: Walk<T>;
  /** 상태도 밖의 경계 사례 */
  extra?: { title: string; run: () => void | Promise<void> }[];
}

/** 시나리오 문서에 들어갈 한 줄. */
export interface Row {
  machine: string;
  id: string;
  kind: "전이" | "유지" | "경로" | "경계";
  from: string;
  event: string;
  to: string;
}
export const rows: Row[] = [];

const pad = (i: number) => String(i + 1).padStart(2, "0");
/** 무작위 걷기에 쓰는 난수. 씨앗이 같으면 같은 순서가 나와 실패를 다시 볼 수 있다. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function checkMachine<T>(id: string, adapter: Adapter<T>): void {
  const d = diagram(id);
  const all = transitionsOf(d);
  const fromStartOnly = new Set(eventsOf(d).filter((e) => all.filter((t) => t.event === e).every((t) => t.from === "start")));
  const L = (s: string) => nodeLabel(d, s);

  describe(`${d.title} [${id}]`, () => {
    all.forEach((t, i) => {
      const sid = `${id}/T${pad(i)}`;
      rows.push({ machine: id, id: sid, kind: "전이", from: L(t.from), event: t.label, to: L(t.to) });
      it(`${sid} ${L(t.from)} —${t.label}→ ${L(t.to)}`, async () => {
        const c = adapter.cases[t.id];
        expect(c, `전이 ${t.id}의 시나리오가 없습니다`).toBeTruthy();
        const before = await c.given();
        expect(await adapter.stateOf(before), "시작 상태").toBe(t.from);
        const after = await c.when(before);
        expect(await adapter.stateOf(after), "이벤트 뒤 상태").toBe(t.to);
        await c.then?.(before, after);
      });
    });

    adapter.ignored.forEach((g, i) => {
      const sid = `${id}/N${pad(i)}`;
      rows.push({ machine: id, id: sid, kind: "유지", from: L(g.state), event: g.label, to: L(g.state) });
      it(`${sid} ${L(g.state)}: ${g.label} → 그대로 ${L(g.state)}`, async () => {
        const before = await g.given();
        expect(await adapter.stateOf(before), "시작 상태").toBe(g.state);
        const after = await g.when(before);
        expect(await adapter.stateOf(after), "이벤트 뒤 상태").toBe(g.state);
        await g.then?.(before, after);
      });
    });

    (adapter.extra ?? []).forEach((x, i) => {
      const sid = `${id}/X${pad(i)}`;
      rows.push({ machine: id, id: sid, kind: "경계", from: "", event: x.title, to: "" });
      it(`${sid} ${x.title}`, x.run);
    });

    it(`${id}: 모든 (상태, 이벤트) 칸에 시나리오가 있다`, () => {
      const missing: string[] = [];
      for (const t of all) if (!adapter.cases[t.id]) missing.push(`전이 ${t.id}`);
      for (const key of Object.keys(adapter.cases)) if (!all.some((t) => t.id === key)) missing.push(`그림에 없는 전이의 시나리오: ${key}`);
      for (const s of statesOf(d)) {
        for (const e of eventsOf(d)) {
          if (fromStartOnly.has(e)) continue;
          const covered = all.some((t) => t.from === s.id && t.event === e) || adapter.ignored.some((g) => g.state === s.id && g.event === e) || adapter.impossible?.[`${s.id}:${e}`];
          if (!covered) missing.push(`${s.label} × ${e}`);
        }
      }
      expect(missing).toEqual([]);
    });

    const walk = adapter.walk;
    if (walk) {
      const seeds = walk.seeds ?? [1, 7, 42, 2026, 31337];
      const steps = walk.steps ?? 200;
      rows.push({ machine: id, id: `${id}/W01`, kind: "경계", from: "", event: `무작위 이벤트 ${steps}번 × 씨앗 ${seeds.length}개: 그림에 없는 전이가 없다`, to: "" });
      it(`${id}/W01 무작위 이벤트 ${steps}번 × 씨앗 ${seeds.length}개: 그림에 없는 전이가 일어나지 않는다`, async () => {
        const names = Object.keys(walk.events);
        const ends = new Set(d.nodes.filter((x) => x.kind === "end").map((x) => x.id));
        const visited = new Set<string>();
        for (const seed of seeds) {
          const rand = rng(seed);
          let cur = await walk.start();
          for (let i = 0; i < steps; i++) {
            const from = await adapter.stateOf(cur);
            visited.add(from);
            if (ends.has(from)) { cur = await walk.start(); continue; }
            const event = names[Math.floor(rand() * names.length)];
            const next = await walk.events[event](cur);
            const to = await adapter.stateOf(next);
            const allowed = to === from ? true : all.some((t) => t.from === from && t.to === to && (t.event === event || event.startsWith(t.event)));
            expect(allowed, `씨앗 ${seed}, ${i}번째: ${L(from)} —${event}→ ${L(to)} 는 그림에 없습니다`).toBe(true);
            cur = next;
          }
        }
        // 걷는 동안 모든 상태를 한 번은 지나야 의미가 있다.
        for (const s of statesOf(d)) expect(visited.has(s.id), `${s.label} 상태를 지나지 않았습니다`).toBe(true);
      });
    }
  });
}

/* ---------- 경로 방식 ---------- */

export interface PathScenario {
  id: string;
  title: string;
  /** 지나가는 전이 id를 순서대로 */
  path: string[];
}
/** 관측한 한 걸음. */
export interface Step {
  from: string;
  event: string;
  to: string;
}

const find = (all: Transition[], id: string) => all.find((t) => t.id === id);
/** 전이 id로 적은 길을 사람이 읽는 글로 바꾼다. */
export function describePath(d: Diagram, path: string[]): string {
  const all = transitionsOf(d);
  const parts: string[] = [];
  path.forEach((id, i) => {
    const t = find(all, id);
    if (!t) return void parts.push(`?${id}`);
    if (i === 0) parts.push(nodeLabel(d, t.from));
    parts.push(`—${t.label}→ ${nodeLabel(d, t.to)}`);
  });
  return parts.join(" ");
}
/** 시나리오 목록 자체의 잘못: 없는 전이, 이어지지 않는 길, 아무 시나리오도 지나지 않는 전이. */
export function pathProblems(d: Diagram, scenarios: PathScenario[]): string[] {
  const all = transitionsOf(d);
  const out: string[] = [];
  const used = new Set<string>();
  for (const s of scenarios) {
    let at = "";
    for (const id of s.path) {
      const t = find(all, id);
      if (!t) { out.push(`${s.id}: 그림에 없는 전이 ${id}`); continue; }
      if (at && t.from !== at) out.push(`${s.id}: ${id}는 ${at}에서 이어지지 않습니다`);
      at = t.to;
      used.add(id);
    }
  }
  for (const t of all) if (!used.has(t.id)) out.push(`어느 시나리오도 지나지 않는 전이: ${t.id}`);
  return out;
}
/** 같은 걸음이 잇따르면(제자리 전이의 반복) 한 번으로 본다. */
export const collapse = (ids: string[]) => ids.filter((x, i) => x !== ids[i - 1]);

export function registerPaths(id: string, scenarios: PathScenario[]): void {
  const d = diagram(id);
  for (const s of scenarios) rows.push({ machine: id, id: s.id, kind: "경로", from: "", event: `${s.title}: ${describePath(d, s.path)}`, to: "" });
}

export function checkPaths(id: string, scenarios: PathScenario[], run: (s: PathScenario) => Promise<Step[]>): void {
  const d = diagram(id);
  const all = transitionsOf(d);
  registerPaths(id, scenarios);
  describe(`${d.title} [${id}]`, () => {
    it(`${id}: 시나리오가 그림의 모든 전이를 지난다`, () => expect(pathProblems(d, scenarios)).toEqual([]));
    for (const s of scenarios) {
      it(`${s.id} ${s.title}`, async () => {
        const steps = await run(s);
        const ids = steps.map((x) => {
          const t = all.find((y) => y.from === x.from && y.event === x.event && y.to === x.to);
          expect(t, `그림에 없는 걸음: ${nodeLabel(d, x.from)} —${x.event}→ ${nodeLabel(d, x.to)}`).toBeTruthy();
          return t!.id;
        });
        expect(collapse(ids)).toEqual(collapse(s.path));
      });
    }
  });
}
