import { expect } from "vitest";
import { appendEntry, createIdentity, mergeLedgers, verifyChain, type EntryInput, type Identity, type Ledger } from "@/lib/ledger";
import type { Adapter } from "../helpers/machine";

/** 한 기기의 원장. */
interface Dev { made: boolean; me: Identity; ledger: Ledger }
const SUB = { name: "김다온", role: "submitter" as const };
const INPUT: Record<string, EntryInput> = {
  sign_record: { type: "record", id: "e1", digest: "d1" },
  sign_approve: { type: "approve", id: "e1", digest: "d2", base: "d1" },
  sign_delete: { type: "delete", id: "e1", digest: "" },
};
let clock = 0;
const sign = (kind: keyof typeof INPUT) => async (d: Dev): Promise<Dev> => ({ ...d, ledger: await appendEntry(d.ledger, d.me, SUB, INPUT[kind], `2026-11-20T00:00:${String(clock++ % 60).padStart(2, "0")}.000Z`) });
const empty = async (): Promise<Dev> => ({ made: true, me: await createIdentity(), ledger: {} });
const lines = async (n: number): Promise<Dev> => {
  let d = await empty();
  for (let i = 0; i < n; i++) d = await sign("sign_record")(d);
  return d;
};
const chain = (d: Dev) => d.ledger[d.me.key];
const edit = (f: (entries: Dev["ledger"][string]["entries"]) => Dev["ledger"][string]["entries"]) => (d: Dev): Dev => ({ ...d, ledger: { ...d.ledger, [d.me.key]: { ...chain(d), entries: f(chain(d).entries.map((e) => ({ ...e }))) } } });

const tamper = edit((es) => { es[1].digest = "바꾼 내용"; return es; });
const drop = edit((es) => [es[0], ...es.slice(2)]);
/** 다른 기기가 서명한 줄을 내 원장의 마지막 줄 자리에 끼워 넣는다. */
const forge = async (d: Dev): Promise<Dev> => {
  const other = await createIdentity();
  const theirs = (await appendEntry({}, other, SUB, INPUT.sign_record))[other.key].entries[0];
  return edit((es) => { const last = es.length - 1; es[last] = { ...es[last], sig: theirs.sig }; return es; })(d);
};
/** 다른 기기는 문제가 있는 사본을 받지 않는다. */
const refused = async (_: Dev, a: Dev) => {
  const got = await mergeLedgers({}, a.ledger);
  expect(got.ledger[a.me.key]).toBeUndefined();
  expect(got.problems.length).toBeGreaterThan(0);
};
const grows = (by: number) => (b: Dev, a: Dev) => expect(chain(a).entries.length - (chain(b)?.entries.length ?? 0)).toBe(by);

export const ledgerAdapter: Adapter<Dev> = {
  async stateOf(d) {
    if (!d.made) return "start";
    const c = chain(d);
    if (!c || !c.entries.length) return "empty";
    return (await verifyChain(d.me.key, c)).length ? "rejected" : "valid";
  },
  cases: {
    "led-key:identity": { given: async () => ({ ...(await empty()), made: false }), when: (d) => ({ ...d, made: true }), then: (_, a) => expect(a.me.key).toMatch(/^[0-9a-f]{32}$/) },
    "led-first:sign_record": { given: empty, when: sign("sign_record"), then: (_, a) => expect(chain(a).entries[0]).toMatchObject({ seq: 0, prev: "", type: "record" }) },
    "led-first:sign_approve": { given: empty, when: sign("sign_approve"), then: grows(1) },
    "led-first:sign_delete": { given: empty, when: sign("sign_delete"), then: grows(1) },
    "led-more:sign_record": { given: () => lines(1), when: sign("sign_record"), then: (_, a) => { expect(chain(a).entries[1].seq).toBe(1); expect(chain(a).entries[1].prev).toMatch(/^[0-9a-f]{64}$/); } },
    "led-more:sign_approve": { given: () => lines(1), when: sign("sign_approve"), then: grows(1) },
    "led-more:sign_delete": { given: () => lines(1), when: sign("sign_delete"), then: grows(1) },
    "led-bad:tamper": { given: () => lines(3), when: tamper, then: refused },
    "led-bad:drop": { given: () => lines(3), when: drop, then: refused },
    "led-bad:forge": { given: () => lines(3), when: forge, then: refused },
  },
  ignored: [],
  impossible: {
    "empty:tamper": "고칠 줄이 없다",
    "empty:drop": "뺄 줄이 없다",
    "empty:forge": "바꿔 넣을 줄이 없다",
  },
  extra: [
    {
      title: "열쇠를 가진 기기가 앞줄을 다른 내용으로 바꿔 끼워도 뒷줄의 해시와 이어지지 않아 드러난다",
      run: async () => {
        const real = await lines(2);
        // 같은 열쇠로 정상 서명한 다른 첫 줄. 서명과 순번은 모두 맞고 해시 사슬만 어긋난다.
        const other = await sign("sign_delete")({ ...real, ledger: {} });
        const spliced = edit((es) => [chain(other).entries[0], es[1]])(real);
        const problems = await verifyChain(real.me.key, chain(spliced));
        expect(problems[0]).toMatchObject({ seq: 1 });
        expect(problems[0].text).toContain("앞줄과 이어지지 않습니다");
      },
    },
    {
      title: "꼬리를 잘라 낸 사본은 그 자체로는 유효하지만, 더 긴 사본을 가진 기기가 지킨다",
      run: async () => {
        const full = await lines(3);
        const cut = edit((es) => es.slice(0, 2))(full);
        expect(await verifyChain(cut.me.key, chain(cut))).toEqual([]);
        const kept = await mergeLedgers(full.ledger, cut.ledger);
        expect(kept.ledger[full.me.key].entries).toHaveLength(3);
        expect(kept.problems).toEqual([]);
        // 짧은 쪽은 긴 사본을 받아 따라잡는다.
        expect((await mergeLedgers(cut.ledger, full.ledger)).ledger[full.me.key].entries).toHaveLength(3);
      },
    },
    {
      title: "같은 순번에 다른 줄이 있으면(갈라진 원장) 문제로 알리고 이 기기의 사본을 지킨다",
      run: async () => {
        const base = await lines(1);
        const a = await sign("sign_record")(base);
        const b = await sign("sign_delete")(base);
        const got = await mergeLedgers(a.ledger, b.ledger);
        expect(got.ledger[a.me.key].entries[1].type).toBe("record");
        expect(got.problems[0].text).toContain("이 기기의 사본과 다릅니다");
      },
    },
    {
      title: "기기마다 원장이 따로 있어 서로의 줄과 충돌하지 않는다",
      run: async () => {
        const a = await lines(2);
        const b = await lines(1);
        const got = await mergeLedgers(a.ledger, b.ledger);
        expect(Object.keys(got.ledger).sort()).toEqual([a.me.key, b.me.key].sort());
        expect(got.problems).toEqual([]);
      },
    },
    {
      title: "열쇠 id와 맞지 않는 공개 열쇠로 바꿔 넣은 원장은 받지 않는다",
      run: async () => {
        const a = await lines(1);
        const other = await createIdentity();
        const swapped: Ledger = { [a.me.key]: { ...chain(a), pub: other.pub } };
        expect((await verifyChain(a.me.key, swapped[a.me.key]))[0].text).toContain("공개 열쇠");
        expect((await mergeLedgers({}, swapped)).ledger).toEqual({});
      },
    },
  ],
};
