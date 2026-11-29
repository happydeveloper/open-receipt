import { expect } from "vitest";
import { AGENT_LIMIT, createLimiter, limitAgent, type LimitResult, type LimitRule } from "@/lib/rate-limit";
import { MemoryStore } from "@/lib/sync-store";
import { joinWaitlist, leaveWaitlist, listWaitlist } from "@/lib/waitlist";
import type { Adapter } from "../helpers/machine";

/* ================= 에이전트 호출 제한 ================= */

/** 작은 한도로 같은 규칙을 본다: 1초에 2번, 하루 4번, 전체 하루 6번. */
const RULE: LimitRule = { burst: 2, burstMs: 1000, daily: 4, globalDaily: 6 };
const DAY = 24 * 60 * 60_000;
interface Lim { check: (key: string) => LimitResult; clock: { t: number }; last: LimitResult | null }
const fresh = (): Lim => {
  const clock = { t: 1_000_000 };
  return { check: createLimiter(RULE, () => clock.t).check, clock, last: null };
};
const call = (wait = 0) => (l: Lim): Lim => { l.clock.t += wait; return { ...l, last: l.check("me") }; };
const others = (n: number) => (l: Lim): Lim => { for (let i = 0; i < n; i++) expect(l.check(`other-${i}`).ok).toBe(true); return l; };
const run = (...steps: ((l: Lim) => Lim)[]) => () => steps.reduce((l, f) => f(l), fresh());
/** 다른 주소들이 전체 한도를 채운 뒤에 부른다. */
const callWhenFull = (l: Lim): Lim => { let i = 0; while (l.check(`filler-${i++}`).ok); return call()(l); };

const open1 = run(call());
const open2 = run(call(), call());
const burst = run(call(), call(), call());
const openAtDaily = run(call(), call(), call(1000), call(1000));
const daily = run(call(), call(), call(1000), call(1000), call(1000));
const global = run(call(), others(5), call(1000));
const retry = (sec: number) => (_: Lim, a: Lim) => expect(a.last!.retryAfter).toBe(sec);

export const rateLimitAdapter: Adapter<Lim> = {
  stateOf: (l) => (!l.last ? "start" : l.last.ok ? "open" : { burst: "burst", daily: "daily", global: "global" }[l.last.reason!]),
  cases: {
    "lim-first:first": { given: fresh, when: call() },
    "lim-ok:call": { given: open1, when: call() },
    "lim-burst:call": { given: open2, when: call(), then: retry(1) },
    "lim-burst-over:call_later": { given: burst, when: call(1000) },
    "lim-burst-over:call_next_day": { given: burst, when: call(DAY) },
    "lim-daily:call": { given: openAtDaily, when: call(1000), then: (_, a) => expect(a.last!.retryAfter).toBeGreaterThan(23 * 3600) },
    "lim-daily-over:call_next_day": { given: daily, when: call(DAY) },
    "lim-global:call_global:open": { given: open1, when: callWhenFull, then: (_, a) => expect(a.last!.reason).toBe("global") },
    "lim-global:call_global:burst": { given: burst, when: callWhenFull },
    "lim-global:call_global:daily": { given: daily, when: callWhenFull },
    "lim-global:call_global:global": { given: global, when: callWhenFull },
    "lim-global-over:call_next_day": { given: global, when: call(DAY) },
  },
  ignored: [
    { state: "open", event: "call_later", label: "10분 뒤 호출", given: open1, when: call(1000) },
    { state: "open", event: "call_next_day", label: "하루 뒤 호출", given: open1, when: call(DAY) },
    {
      state: "burst", event: "call", label: "거절된 뒤 곧바로 다시 호출 (횟수에 넣지 않음)", given: burst, when: (l) => call()(call()(call()(l))),
      // 거절된 호출을 셌다면 기다린 뒤에도 풀리지 않았을 것이다.
      then: (_, a) => expect(call(1000)(a).last!.ok).toBe(true),
    },
    { state: "daily", event: "call", label: "다시 호출", given: daily, when: call() },
    { state: "daily", event: "call_later", label: "10분 뒤 호출 (하루 한도는 풀리지 않음)", given: daily, when: call(1000) },
    { state: "global", event: "call", label: "다시 호출", given: global, when: call() },
    { state: "global", event: "call_later", label: "10분 뒤 호출 (전체 한도는 풀리지 않음)", given: global, when: call(1000) },
  ],
  walk: {
    start: open1,
    events: { call: call(), call_later: call(1000), call_next_day: call(DAY), call_global: callWhenFull },
    steps: 300,
  },
  extra: [
    {
      title: "한 주소가 막혀도 다른 주소는 받는다",
      run: () => {
        const l = burst();
        expect(l.last!.ok).toBe(false);
        expect(l.check("someone-else").ok).toBe(true);
      },
    },
    {
      title: "실제 한도: 10분에 80번, 하루 400번, 전체 3,000번",
      run: () => {
        expect(AGENT_LIMIT).toEqual({ burst: 80, burstMs: 600_000, daily: 400, globalDaily: 3000 });
        const clock = { t: 0 };
        const lim = createLimiter(AGENT_LIMIT, () => clock.t);
        for (let i = 0; i < 80; i++) expect(lim.check("a").ok).toBe(true);
        expect(lim.check("a")).toMatchObject({ ok: false, reason: "burst", retryAfter: 600 });
      },
    },
    {
      title: "거절은 429, Retry-After, CORS 헤더, 한국어 안내로 돌려준다",
      run: async () => {
        const lim = createLimiter({ burst: 1, burstMs: 1000, daily: 9, globalDaily: 9 }, () => 0);
        const req = () => new Request("http://test.local/api/agent/expense", { method: "POST", headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" } });
        expect(limitAgent(req(), { "Access-Control-Allow-Origin": "*" }, lim)).toBeNull();
        const res = limitAgent(req(), { "Access-Control-Allow-Origin": "*" }, lim)!;
        expect(res.status).toBe(429);
        expect(res.headers.get("Retry-After")).toBe("1");
        expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
        expect((await res.json()).error).toContain("직접 입력으로 계속");
        // 주소는 x-forwarded-for의 첫 값으로 가른다.
        const elsewhere = new Request("http://test.local/api/agent/expense", { method: "POST", headers: { "x-forwarded-for": "198.51.100.7" } });
        expect(limitAgent(elsewhere, {}, lim)).toBeNull();
      },
    },
  ],
};

/* ================= 출시 알림 신청 ================= */

interface Wait { made: boolean; store: MemoryStore; last?: Response }
const EMAIL = "chongmu@example.com";
const off = (): Wait => ({ made: true, store: new MemoryStore() });
const join = (body: object) => async (w: Wait): Promise<Wait> => ({ ...w, last: await joinWaitlist(w.store, body, `2026-11-2${w.store.data.size}T00:00:00.000Z`) });
const leave = (body: object) => async (w: Wait): Promise<Wait> => ({ ...w, last: await leaveWaitlist(w.store, body) });
const on = () => join({ email: EMAIL, consent: true, org: "다온 나눔모임" })(off());
const code = (n: number) => (_: Wait, a: Wait) => expect(a.last!.status).toBe(n);

export const waitlistAdapter: Adapter<Wait> = {
  async stateOf(w) {
    if (!w.made) return "start";
    const list = await listWaitlist(w.store);
    expect(list.length).toBeLessThanOrEqual(1);
    return list.some((x) => x.email === EMAIL) ? "on" : "off";
  },
  cases: {
    "wait-open:open": { given: () => ({ ...off(), made: false }), when: (w) => ({ ...w, made: true }) },
    "wait-join:join": {
      given: off, when: join({ email: `  ${EMAIL.toUpperCase()} `, consent: true, org: "다온 나눔모임", use: "동아리 회비 정산" }),
      then: async (_, a) => { expect(a.last!.status).toBe(200); expect((await listWaitlist(a.store))[0]).toMatchObject({ email: EMAIL, org: "다온 나눔모임", use: "동아리 회비 정산" }); },
    },
    "wait-leave:leave": { given: on, when: leave({ email: EMAIL }), then: async (_, a) => { expect(a.last!.status).toBe(200); expect(a.store.data.size).toBe(0); } },
  },
  ignored: [
    { state: "off", event: "join", label: "이메일이 이상함 (400)", given: off, when: join({ email: "이메일아님", consent: true }), then: code(400) },
    { state: "off", event: "join_no_consent", label: "동의 없이 신청 (400)", given: off, when: join({ email: EMAIL }), then: code(400) },
    { state: "off", event: "join_bot", label: "숨은 칸을 채운 자동 프로그램 (200이지만 저장하지 않음)", given: off, when: join({ email: EMAIL, consent: true, website: "http://spam.example" }), then: code(200) },
    { state: "off", event: "leave", label: "등록한 적 없는 이메일을 취소 (200, 등록 여부를 알려 주지 않음)", given: off, when: leave({ email: EMAIL }), then: code(200) },
    {
      state: "on", event: "join", label: "같은 이메일로 다시 신청 (한 번만 저장, 처음 동의한 시각 유지)", given: on, when: join({ email: EMAIL, consent: true, org: "다른 이름" }),
      then: async (b, a) => { expect(a.last!.status).toBe(200); expect(await listWaitlist(a.store)).toEqual(await listWaitlist(b.store)); },
    },
    { state: "on", event: "leave_other", label: "다른 이메일을 취소", given: on, when: leave({ email: "other@example.com" }), then: code(200) },
    { state: "on", event: "leave_bad", label: "이상한 이메일로 취소 (400)", given: on, when: leave({ email: "@" }), then: code(400) },
  ],
  walk: {
    start: off,
    events: {
      join: join({ email: EMAIL, consent: true }), join_bad: join({ email: "x", consent: true }), join_no_consent: join({ email: EMAIL }), join_bot: join({ email: EMAIL, consent: true, website: "x" }),
      leave: leave({ email: EMAIL }), leave_other: leave({ email: "other@example.com" }),
    },
    steps: 120,
  },
  extra: [
    {
      title: "저장소가 연결되지 않았으면 503으로 알리고 아무것도 받지 않는다",
      run: async () => {
        expect((await joinWaitlist(null, { email: EMAIL, consent: true })).status).toBe(503);
        expect((await leaveWaitlist(null, { email: EMAIL })).status).toBe(503);
      },
    },
    {
      title: "너무 긴 값은 잘라서 저장한다",
      run: async () => {
        const w = await join({ email: EMAIL, consent: true, org: "가".repeat(500), use: "나".repeat(500) })(off());
        const saved = (await listWaitlist(w.store))[0];
        expect(saved.org).toHaveLength(80);
        expect(saved.use).toHaveLength(200);
      },
    },
  ],
};
