// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 기록과 설정. 이 기기에 있는 지출 목록과 단체 설정을 읽고, 바꾸는 요청을 한 길로 받는다.
 *
 *   persist(next)       기록을 바꾸는 단 하나의 길: 마감 잠금 → 변경 이력 → 시각 → 서명 요청 → 기기 저장
 *   keep(settings)      설정을 바꾸는 길. 함께 쓰는 설정이 바뀌었으면 동기화 모듈에 알린다
 *   acceptSynced(…)     동기화 결과를 받는 길. 마감 잠금과 변경 이력을 거치지 않는다
 *   acceptRestored(…)   복구 지점에서 되돌린 결과를 받는 길. 마감 잠금, 변경 이력, 새 시각을 거치지 않는다 (설계 D1)
 *   edits               사람이 기록을 바꾼 횟수. 방금 한 삭제·떼기의 "되돌리기"가 아직 유효한지 화면이 견주는 데 쓴다
 *   markBackedUp(at)    백업 파일을 내려받은 시각을 적어 둔다
 *   latest()            비동기 코드가 읽는 "지금 값". 동기화와 서명은 비동기로 돌아서, 끝날 때쯤이면
 *                       화면 상태(state)가 이미 바뀌어 있을 수 있다. 그래서 state 대신 이것을 읽는다
 *
 * 서명(use-ledger)과 시각 보정·공유 설정 표식(use-workspace)은 이 모듈보다 뒤에 만들어지므로,
 * 각 모듈이 host에 자기 일을 꽂아 둔다. 화면은 host를 쓰지 않는다.
 * 화면 문구는 여기 없다. 저장을 막았거나 실패한 사실은 on으로 알리고, 무슨 말로 보일지는 틀과 화면이 정한다.
 */
"use client";

import { useMemo, useRef, useState } from "react";
import { categoryChoices } from "@/lib/categories";
import { guardClosed } from "@/lib/closing";
import { sortByDate } from "@/lib/csv";
import { logEdits } from "@/lib/history";
import { vendorsOf } from "@/lib/report";
import { DEMO_PROJECT } from "@/lib/seed";
import { BACKUP_KEY, EMPTY_SETTINGS, loadSettings, saveSettings, SETTINGS_KEY, type Settings } from "@/lib/settings";
import { duplicateIds, needsAttention } from "@/lib/status";
import { hydrateImages, loadExpenses, saveExpenses, STORAGE_KEY } from "@/lib/storage";
import { touchChanged } from "@/lib/sync-merge";
import type { Expense } from "@/lib/types";
import { deviceMasked, spaceKV } from "./device";

/** 이름을 적지 않은 기기가 기록에 남기는 이름 */
export const NO_NAME = "담당자";

/** 뒤에 만들어지는 상태 모듈이 꽂아 두는 일 */
export interface RecordsHost {
  /** 바뀐 만큼 원장에 서명한다 (use-ledger) */
  sign(prev: Expense[], next: Expense[]): void;
  /** 기록에 찍을 지금 시각 (use-workspace가 서버 시계에 맞춰 보정한다) */
  stampNow(): string;
  /** 함께 쓰는 설정이 바뀌었다 (use-workspace가 바꾼 시각을 적어 둔다) */
  sharedChanged(): void;
}
/** 화면에 알릴 일. 문구는 받는 쪽이 정한다. */
export interface RecordsEvents {
  /** 마감된 사업을 건드리는 변경을 되돌렸다 */
  blocked(projects: string[]): void;
  /** 기기 저장 공간이 모자라 저장하지 못했다 */
  saveFailed(): void;
}

export function useRecords(on: RecordsEvents) {
  const [list, setList] = useState<Expense[]>([]);
  const [settings, setSettings] = useState<Settings>(EMPTY_SETTINGS);
  /** 지금 보는 사업·행사 */
  const [project, setProject] = useState(DEMO_PROJECT);
  /** 마지막으로 백업 파일을 내려받은 시각. 없으면 빈 글 */
  const [lastBackupAt, setLastBackupAt] = useState("");
  /** 지금 값의 거울. 비동기 코드는 state 대신 항상 최신 값이 들어 있는 이것을 읽는다. */
  const live = useRef({ list: [] as Expense[], settings: EMPTY_SETTINGS, edits: 0 });
  const [edits, setEdits] = useState(0);
  const bump = () => { live.current.edits += 1; setEdits(live.current.edits); };
  const host = useRef<RecordsHost>({ sign: () => {}, stampNow: () => new Date().toISOString(), sharedChanged: () => {} });
  live.current.list = list; live.current.settings = settings;

  /** 기기 저장소에서 설정과 기록을 읽는다. 사진은 큰 보관함에서 불러와 채운 뒤 full로 돌려준다. */
  const load = () => {
    const st = loadSettings(spaceKV());
    const loaded = loadExpenses(spaceKV()) ?? [];
    setSettings(st);
    setList(loaded);
    try { setLastBackupAt(spaceKV().getItem(BACKUP_KEY) ?? ""); } catch { /* 읽지 못하면 백업한 적 없는 것으로 본다 */ }
    if (st.projects[0]) setProject(st.projects[0]);
    const full = hydrateImages(loaded, deviceMasked).then((all) => {
      setList(all); live.current.list = all; live.current.settings = st;
      return all;
    });
    return { settings: st, list: loaded, full };
  };

  const keep = (next: Settings) => {
    const prev = live.current.settings;
    const sharedChanged = prev.org !== next.org || prev.funder !== next.funder || prev.approver !== next.approver || prev.projects.join("|") !== next.projects.join("|") || prev.sponsorView !== next.sponsorView || prev.sponsorNames !== next.sponsorNames || prev.submitterApproves !== next.submitterApproves || JSON.stringify(prev.budgets) !== JSON.stringify(next.budgets) || JSON.stringify(prev.closed) !== JSON.stringify(next.closed) || prev.categories.join("|") !== next.categories.join("|");
    setSettings(next); live.current.settings = next; saveSettings(spaceKV(), next);
    if (sharedChanged) host.current.sharedChanged();
  };
  /** system: 사진 크기를 다시 맞추는 것처럼 내용을 바꾸지 않는 내부 저장. 마감 잠금을 따지지 않는다. */
  const persist = (input: Expense[], system = false) => {
    const prev = live.current.list;
    // 마감된 사업을 건드리는 변경은 여기서 한 번 더 걸러 되돌린다 (화면에서 먼저 막지만, 빠뜨린 길이 있어도 새지 않게).
    const guarded = system ? { list: input, blocked: 0, projects: [] as string[] } : guardClosed(prev, input, live.current.settings.closed);
    const raw = guarded.list;
    if (guarded.blocked) setTimeout(() => on.blocked(guarded.projects), 0);
    // 확정된 기록을 고쳤으면 무엇을 고쳤는지 이력에 남긴 뒤, 바뀐 기록에 시각을 찍는다.
    const at = host.current.stampNow();
    const next = touchChanged(prev, logEdits(prev, raw, live.current.settings.submitter || NO_NAME, at), at);
    setList(next); live.current.list = next;
    host.current.sign(prev, next);
    if (!saveExpenses(spaceKV(), next, deviceMasked)) on.saveFailed();
    if (!system) bump();
  };
  /** 동기화로 합쳐진 기록과 설정을 받는다. 다른 기기에서 이미 거친 변경이라 마감 잠금과 이력을 다시 거치지 않는다. */
  const acceptSynced = (expenses: Expense[], nextSettings: Settings) => {
    setList(expenses); live.current.list = expenses;
    saveExpenses(spaceKV(), expenses, deviceMasked);
    setSettings(nextSettings); live.current.settings = nextSettings; saveSettings(spaceKV(), nextSettings);
  };
  /**
   * 복구 지점에서 되돌린 기록과 설정을 받는다. 그때의 모습 그대로 두어야 하므로 시각을 새로 찍지 않고,
   * 마감 잠금과 변경 이력도 거치지 않는다. 내용이 바뀐 만큼은 이 기기가 서명해 둔다.
   * 저장하지 못했으면 false.
   */
  const acceptRestored = (expenses: Expense[], nextSettings: Settings): boolean => {
    const prev = live.current.list;
    setList(expenses); live.current.list = expenses;
    host.current.sign(prev, expenses);
    const saved = saveExpenses(spaceKV(), expenses, deviceMasked);
    setSettings(nextSettings); live.current.settings = nextSettings;
    const kept = saveSettings(spaceKV(), nextSettings);
    bump();
    if (!saved) on.saveFailed();
    return saved && kept;
  };
  /** 백업 파일을 내려받은 시각을 적어 둔다. */
  const markBackedUp = (at: string) => {
    try { spaceKV().setItem(BACKUP_KEY, at); } catch { /* 적어 두지 못해도 백업은 내려받았다 */ }
    setLastBackupAt(at);
  };
  /** 기기에 둔 기록과 설정을 지운다. 화면의 값은 그대로다 (바로 이어서 새 값을 저장할 때 쓴다). */
  const wipeStored = () => { spaceKV().removeItem(STORAGE_KEY); spaceKV().removeItem(SETTINGS_KEY); };

  const vendors = useMemo(() => vendorsOf(list), [list]);
  /** 지금 보는 사업 말고 기록이 있는 사업과 건수. 다른 사람이 다른 사업에 올린 기록을 놓치지 않게 목록 화면에 보인다 */
  const elsewhere = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of list) if (e.project && e.project !== project) m.set(e.project, (m.get(e.project) ?? 0) + 1);
    return [...m.entries()];
  }, [list, project]);
  const projects = useMemo(() => [...new Set([...settings.projects, project, ...list.map((e) => e.project)].filter(Boolean))], [list, project, settings.projects]);
  /** 지금 보는 사업의 기록 (날짜순) */
  const mine = useMemo(() => sortByDate(list.filter((e) => e.project === project)), [list, project]);
  const attention = useMemo(() => needsAttention(mine), [mine]);
  // 예산을 적을 항목: 이 사업의 기록에 쓰인 예산 항목, 이미 예산을 정한 항목, 방금 추가한 항목
  const budgetCats = useMemo(() => categoryChoices(settings.categories, [...mine.map((e) => e.budgetCategory), ...Object.keys(settings.budgets[project] ?? {})]), [mine, settings.budgets, settings.categories, project]);
  // 고르거나 에이전트에 알려 줄 예산 항목: 단체의 목록에, 어느 사업에서든 이미 쓰인 항목을 더한 것
  const allCats = useMemo(() => categoryChoices(settings.categories, list.map((e) => e.budgetCategory)), [settings.categories, list]);
  // 같은 영수증은 다른 사업 이름으로 올라올 수도 있어 전체 기록에서 찾는다.
  const dupIds = useMemo(() => duplicateIds(list), [list]);

  return {
    list, settings, project, setProject, lastBackupAt, edits,
    load, persist, keep, acceptSynced, acceptRestored, markBackedUp, wipeStored,
    /** 비동기 코드가 읽는 지금 값 */
    latest: () => live.current as Readonly<{ list: Expense[]; settings: Settings; edits: number }>,
    host,
    vendors, elsewhere, projects, mine, attention, budgetCats, allCats, dupIds,
  };
}
export type Records = ReturnType<typeof useRecords>;
