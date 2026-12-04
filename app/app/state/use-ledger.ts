// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 서명 원장. 바뀐 기록에 이 기기의 열쇠로 서명한 줄을 차례로 덧붙이고, 기록마다 서명 확인 결과를 낸다.
 *
 *   sign(prev, next)   기록이 바뀐 만큼 서명해 덧붙인다 (use-records의 persist가 부른다)
 *   mergeFrom(ledger)  동기화로 받은 원장을 지금 사본과 합친다
 *   settled()          줄 세운 서명이 모두 끝나기를 기다린다 (올리기 전에)
 *   audits, summary, reportPrint   기록·원장이 바뀔 때마다 다시 계산한 확인 결과와 지문
 *
 * 원장을 바꾸는 일은 한 줄로 세워 차례로 한다. 줄 안에서는 state가 아니라 지금 사본(latest)을 읽는다.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { appendEntry, auditRecord, createIdentity, diffEntries, loadLedger, mergeLedgers, recordsFingerprint, saveLedger, summarize, type Audit, type Ledger, type LedgerState, type LedgerSummary, type Problem } from "@/lib/ledger";
import type { Expense } from "@/lib/types";
import { spaceKV } from "./device";
import type { Records } from "./use-records";

export function useLedger(records: Records) {
  const { list, project, settings } = records;
  // 서명 원장: 이 기기의 열쇠와, 모든 기기 원장의 사본
  const [led, setLed] = useState<LedgerState>({ me: null, ledger: {} });
  const [problems, setProblems] = useState<Problem[]>([]);
  const [audits, setAudits] = useState<Record<string, Audit>>({});
  const [summary, setSummary] = useState<LedgerSummary | null>(null);
  const [reportPrint, setReportPrint] = useState("");
  /** 지금 사본의 거울. 줄 세운 일은 이것을 읽고 고친다. */
  const live = useRef<LedgerState>({ me: null, ledger: {} });
  const queue = useRef<Promise<void>>(Promise.resolve());
  /** 원장을 바꾸는 일은 한 줄로 세워 차례로 한다 (서명과 동기화가 서로 덮어쓰지 않게). */
  const withLedger = (fn: (st: LedgerState) => Promise<LedgerState>) => {
    queue.current = queue.current.then(async () => {
      const next = await fn(live.current);
      live.current = next; setLed(next); saveLedger(spaceKV(), next);
    }).catch(() => { /* 서명하지 못해도 기록은 저장되어 있다. 화면의 서명 표시로 드러난다. */ });
    return queue.current;
  };
  /** 기록이 바뀐 만큼 이 기기의 원장에 서명해 덧붙인다. 열쇠가 없으면 이때 만든다. */
  const sign = (prev: Expense[], next: Expense[]) => withLedger(async (st) => {
    const inputs = await diffEntries(prev, next);
    if (!inputs.length) return st;
    const me = st.me ?? await createIdentity();
    const now = records.latest().settings;
    const who = { name: now.submitter.trim(), role: now.role === "approver" ? "approver" as const : "submitter" as const };
    let ledger = st.ledger;
    for (const input of inputs) ledger = await appendEntry(ledger, me, who, input);
    return { me, ledger };
  });
  records.host.current.sign = (prev, next) => { void sign(prev, next); };

  /** 기기에 둔 원장을 연다. 원장이 생기기 전부터 있던 기록은 이 기기가 지금 내용 그대로 서명해 둔다. */
  const open = (full: Expense[]) => {
    const kept = loadLedger(spaceKV());
    live.current = kept; setLed(kept);
    if (!kept.me && full.length) void sign([], full);
  };
  /** 받은 원장을 지금 사본과 합친다. 줄 세워 하므로, 그 사이 이 기기가 쓴 줄도 남는다. */
  const mergeFrom = (ledger: Ledger) => withLedger(async (cur) => ({ me: cur.me, ledger: (await mergeLedgers(cur.ledger, ledger)).ledger }));

  // 기록을 원장과 견준 결과와 지문. 기록이나 원장이 바뀔 때마다 다시 계산한다.
  useEffect(() => {
    let alive = true;
    (async () => {
      const out: Record<string, Audit> = {};
      for (const e of list) out[e.id] = await auditRecord(e, led.ledger, { submitterApproves: settings.submitterApproves });
      const sum = await summarize(led.ledger);
      const print = await recordsFingerprint(list.filter((e) => e.project === project));
      if (alive) { setAudits(out); setSummary(sum); setReportPrint(print); }
    })();
    return () => { alive = false; };
  }, [list, led.ledger, project, settings.submitterApproves]);

  // 이 기기가 원장에 쓴 줄 수. 줄이 늘면 다른 기기에 전하려고 동기화한다.
  const myLines = led.me ? led.ledger[led.me.key]?.entries.length ?? 0 : 0;

  return {
    led, problems, setProblems, audits, summary, reportPrint, myLines,
    sign, mergeFrom, open,
    settled: () => queue.current,
    /** 비동기 코드가 읽는 지금 사본 */
    latest: () => live.current,
  };
}
export type LedgerModule = ReturnType<typeof useLedger>;
