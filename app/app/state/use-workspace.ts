// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 단체 공간 (기기 간 공유). 만들기·참여·끊기, 받아서 합치고 올리기(sync), 들어온 소식.
 *
 *   create(pass)          단체 공간을 만들고 처음 맞춘다. 암호를 주면 암호로 잠근 공간이다
 *   checkInvite(ws, pass) 암호로 잠긴 초대를 열어 보고, 서버의 기록이 풀리는지 확인한다
 *   join(ws)              이 기기를 그 단체 공간에 잇는다 (맞추는 것은 sync)
 *   leave()               이 기기의 연결을 끊는다. 기록은 남는다
 *   sync(ws, quiet)       받아서 합치고, 합친 것을 올린다. 도는 중에 또 부르면 끝난 뒤 한 번 더 돈다
 *   bury(ids)             지운 기록이 다른 기기에서 되살아나지 않게 삭제 기록을 남긴다
 *   relink(meta)          복구 지점에 담겨 있던 연결로 되돌린다 (연결이 없었으면 끊는다)
 *
 * 열 때, 다시 돌아왔을 때, 기록이나 단체 정보가 바뀐 뒤, 그리고 화면을 열어 둔 동안 드문드문 스스로 맞춘다.
 * 맞추는 일은 비동기라서 state가 아니라 지금 값(이 모듈의 live, records.latest(), ledger.latest())을 읽는다.
 *
 * 아직 여기 남아 있는 화면 문구: 들어온 소식(toast로 건넨다)과 동기화 안내(note). 다음 단계에서 결과 값으로 바꿔 화면으로 옮긴다.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { normalizeCategories } from "@/lib/categories";
import { normalizeClosings } from "@/lib/closing";
import { mapPhotos, MAX_PHOTO_CHARS, slotsOf } from "@/lib/photos";
import { normalizeBudgets, type Settings } from "@/lib/settings";
import { canOpen, EMPTY_META, httpApi, loadMeta, saveMeta, SYNC_KEY, syncNow, type SyncMeta } from "@/lib/sync-client";
import { inviteCode, newLockedWorkspace, newWorkspace, unlockInvite, viewCode, viewerWorkspace, type Workspace } from "@/lib/sync-crypto";
import { keepLocalEdits } from "@/lib/sync-merge";
import { fittedOriginals, spaceKV } from "./device";
import { fitPhoto } from "./photo";
import type { LedgerModule } from "./use-ledger";
import type { Records } from "./use-records";

/** 단체 공간에서 화면을 열어 둔 동안 다른 사람의 변경을 묻는 간격 */
const POLL_MS = 20_000;

export interface WorkspaceDeps {
  records: Records;
  ledger: LedgerModule;
  /** 기기에서 기록을 다 불러왔는지. 그 전에는 스스로 맞추지 않는다 */
  ready: boolean;
  /** 들어온 소식을 알린다 */
  toast(text: string): void;
  /** 들어온 기록을 따라 보는 사업을 바꿨다 */
  onProjectOpened(): void;
}

export function useWorkspace({ records, ledger, ready, toast, onProjectOpened }: WorkspaceDeps) {
  const { list, settings, project, setProject, persist } = records;
  const [meta, setMeta] = useState<SyncMeta>(EMPTY_META);
  const [syncing, setSyncing] = useState(false);
  const [note, setNote] = useState("");
  const [syncCount, setSyncCount] = useState(0);
  const [viewerLink, setViewerLink] = useState("");
  /** 지금 값의 거울. 비동기 코드는 state 대신 항상 최신 값이 들어 있는 이것을 읽는다. */
  const live = useRef({ meta: EMPTY_META, busy: false, noteIsError: false, again: null as null | { quiet: boolean } });
  const lastSyncAt = useRef(0);
  live.current.meta = meta;

  /**
   * 기록에 찍을 지금 시각. 단체 공간을 쓰면 서버 시계에 맞춰 보정한다.
   * 기기마다 시계가 조금씩 달라서, 그대로 찍으면 시계가 빠른 기기의 수정이 늘 이긴다.
   */
  const stampNow = () => new Date(Date.now() + (live.current.meta.ws ? live.current.meta.clockOffset ?? 0 : 0)).toISOString();
  const keepMeta = (m: SyncMeta) => { setMeta(m); live.current.meta = m; saveMeta(spaceKV(), m); };
  records.host.current.stampNow = stampNow;
  records.host.current.sharedChanged = () => { if (live.current.meta.ws) keepMeta({ ...live.current.meta, sharedAt: stampNow() }); };

  /** 단체 공간과 맞춘다. 받아서 합치고, 합친 것을 올린다. */
  async function doSync(ws: Workspace | null = live.current.meta.ws, quiet = false) {
    if (!ws) return;
    // 동기화 중에 또 요청이 오면, 끝난 뒤 한 번 더 돌린다 (그 사이의 변경을 놓치지 않도록).
    if (live.current.busy) { live.current.again = { quiet: quiet && (live.current.again?.quiet ?? true) }; return; }
    live.current.busy = true; setSyncing(true); lastSyncAt.current = Date.now();
    try {
      await ledger.settled(); // 방금 바꾼 기록의 서명이 끝난 뒤에 올린다
      // 예전에 저장된 사진 가운데 서버가 받지 못할 만큼 큰 것은 올리기 전에 줄인다.
      const oversized = records.latest().list.flatMap(slotsOf).filter((s) => (s.image?.length ?? 0) > MAX_PHOTO_CHARS);
      if (oversized.length) {
        const fitted = new Map<string, string>();
        for (const s of oversized) { try { fitted.set(s.key, await fitPhoto(s.image!)); } catch { /* 줄이지 못한 사진은 아래에서 실패로 센다 */ } }
        persist(records.latest().list.map((e) => mapPhotos(e, (img, key) => fitted.get(key) ?? img)), true);
      }
      const { list: cur, settings: st } = records.latest();
      const m = live.current.meta;
      const out = await syncNow(ws, {
        expenses: cur, tombstones: m.tombstones, uploaded: m.uploaded, sharedAt: m.sharedAt, ledger: ledger.latest().ledger, version: m.version,
        shared: { org: st.org, projects: st.projects, funder: st.funder, approver: st.approver, sponsorView: st.sponsorView, sponsorNames: st.sponsorNames, submitterApproves: st.submitterApproves, budgets: st.budgets, closed: st.closed, categories: st.categories },
      }, httpApi(), undefined, fittedOriginals);
      if (out.changed) {
        // 다른 사람이 올린 기록이나 승인이 들어왔으면 알린다. 조용히 도는 자동 동기화에서도 알린다.
        const parts: string[] = [];
        if (out.news.added) parts.push(`${out.news.addedBy.length ? `${out.news.addedBy.slice(0, 3).join(", ")} 님이 올린 ` : ""}지출 ${out.news.added}건이 들어왔습니다.`);
        if (out.news.approved) parts.push(`${out.news.approvedBy.length ? `${out.news.approvedBy.slice(0, 3).join(", ")} 님이 ` : ""}${out.news.approved}건을 승인했습니다.`);
        if (out.news.returned) parts.push(`${out.news.returnedBy.length ? `${out.news.returnedBy.slice(0, 3).join(", ")} 님이 ` : ""}${out.news.returned}건을 되돌렸습니다. 사유를 확인해 주세요.`);
        // 들어온 기록이 지금 보는 사업이 아닌 곳에 있으면 어디에 있는지 알린다. 지금 보는 사업이 비어 있고 한 곳에만 들어왔으면 그 사업을 연다.
        const had = new Set(cur.map((e) => e.id));
        const landed = [...new Set(out.expenses.filter((e) => !had.has(e.id) && e.project).map((e) => e.project))];
        const elsewhereNew = landed.filter((p) => p !== project);
        if (out.news.added && elsewhereNew.length) {
          if (landed.length === 1 && !out.expenses.some((e) => e.project === project)) { setProject(landed[0]); onProjectOpened(); }
          else parts.push(`"${elsewhereNew.slice(0, 3).join('", "')}" 사업에 있습니다. 위의 사업·행사에서 골라 보세요.`);
        }
        if (parts.length) toast(parts.join(" "));
        // 두 기기의 수정이 섞인 기록은 어느 기기도 서명한 적 없는 내용이다. 합친 이 기기가 서명해 둔다.
        if (out.mergedIds.length) {
          const mixed = new Map(out.expenses.filter((e) => out.mergedIds.includes(e.id)).map((e) => [e.id, e]));
          void ledger.sign(cur, cur.map((e) => mixed.get(e.id) ?? e));
        }
        // 동기화하는 사이에 이 기기에서 적거나 고치거나 지운 것은 결과 위에 되살린다. 그대로 덮어쓰면 방금 적은 기록이 사라진다.
        const kept = keepLocalEdits(cur, records.latest().list, out.expenses);
        if (kept.dirty) live.current.again ??= { quiet: true }; // 되살린 변경을 올리려고 한 번 더 돈다
        const now = records.latest().settings;
        const nextSt: Settings = { ...now, ...out.shared, sponsorView: out.shared.sponsorView === true, sponsorNames: out.shared.sponsorNames === true, submitterApproves: out.shared.submitterApproves === true, budgets: normalizeBudgets(out.shared.budgets), closed: normalizeClosings(out.shared.closed), categories: out.shared.categories ? normalizeCategories(out.shared.categories) : now.categories, onboarded: true };
        records.acceptSynced(kept.expenses, nextSt);
        if (!out.shared.projects.includes(project) && out.shared.projects[0]) setProject(out.shared.projects[0]);
      }
      // 동기화하는 사이에 이 기기가 쓴 줄이 있을 수 있으니, 받은 원장을 지금 사본과 다시 합친다.
      await ledger.mergeFrom(out.ledger);
      ledger.setProblems(out.ledgerProblems);
      // 동기화하는 사이에 이 기기에서 지운 기록의 삭제 표시는 남긴다 (결과에는 없다).
      const tombstones = { ...out.tombstones };
      for (const [id, at] of Object.entries(live.current.meta.tombstones)) if (!(id in m.tombstones) && !(id in tombstones)) tombstones[id] = at;
      keepMeta({ ws, version: out.version, uploaded: out.uploaded, tombstones, sharedAt: out.sharedAt, syncedAt: out.syncedAt, clockOffset: out.clockOffset });
      // 자동 동기화는 조용히: 앞서 보인 오류만 지우고, 직접 누른 동기화의 안내는 그대로 둔다.
      if (out.failedUploads) { setNote(`동기화했지만 사진 ${out.failedUploads}장을 올리지 못했습니다. 다른 기기와 후원자에게는 이 사진이 보이지 않습니다. 잠시 뒤 다시 동기화해 보고, 계속되면 그 지출의 사진을 다시 올려 주세요.`); }
      else if (out.docUsage > 0.8) setNote(`동기화했습니다. 단체 공간이 ${Math.round(out.docUsage * 100)}% 찼습니다. 가득 차면 더 올릴 수 없으니, 끝난 사업의 기록은 백업한 뒤 지워 주세요.`);
      else if (out.missingImages) setNote(`동기화했습니다. 영수증 사진 ${out.missingImages}장은 아직 올라오지 않았습니다.`);
      else if (!quiet) setNote("동기화했습니다.");
      else if (live.current.noteIsError) setNote("");
      // 사진을 올리지 못한 안내는 다음 자동 동기화에서 풀리면 지워지도록 오류로 표시해 둔다.
      live.current.noteIsError = out.failedUploads > 0;
    } catch (e: any) {
      live.current.noteIsError = true;
      setNote(e?.message || "동기화하지 못했습니다. 기록은 이 기기에 그대로 있습니다.");
    } finally {
      live.current.busy = false;
      const again = live.current.again;
      live.current.again = null;
      if (!quiet) setSyncCount((c) => c + 1); // 직접 누른 동기화가 끝났음을 알린다
      if (again) void doSync(undefined, again.quiet);
      else setSyncing(false);
    }
  }

  // 열 때, 다시 돌아왔을 때, 기록이나 단체 정보가 바뀐 뒤에 자동으로 맞춘다.
  useEffect(() => {
    if (!ready || !meta.ws) return;
    const t = setTimeout(() => doSync(undefined, true), 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, meta.ws?.id, list, ledger.myLines, settings.org, settings.funder, settings.approver, settings.projects.join("|"), settings.sponsorView, settings.sponsorNames, settings.submitterApproves, JSON.stringify(settings.budgets)]);
  // 화면을 열어 둔 채 가만히 있어도 다른 사람이 올린 기록을 받는다. 화면이 보일 때만, 드문드문 묻는다.
  // 바뀐 것이 없으면 서버는 "그대로"라고만 답하고 이 기기도 아무것도 올리지 않는다.
  useEffect(() => {
    if (!ready || !meta.ws) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible" && !live.current.busy && Date.now() - lastSyncAt.current > POLL_MS - 1000) void doSync(undefined, true);
    }, POLL_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, meta.ws?.id]);
  // 후원자용 보기 링크: 구성원 열쇠에서 한 방향으로 만든 열쇠를 담는다.
  useEffect(() => {
    if (!meta.ws) return setViewerLink("");
    let alive = true;
    viewerWorkspace(meta.ws).then((v) => alive && setViewerLink(`${window.location.origin}/v#${viewCode(v)}`));
    return () => { alive = false; };
  }, [meta.ws?.id, meta.ws?.key]);
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === "visible") doSync(undefined, true); };
    document.addEventListener("visibilitychange", onFocus);
    return () => document.removeEventListener("visibilitychange", onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 기기에 둔 연결 정보를 읽는다. */
  const load = () => setMeta(loadMeta(spaceKV()));
  /** 이 기기의 연결을 끊는다. 기록은 이 기기에 남는다. */
  function leave() {
    spaceKV().removeItem(SYNC_KEY);
    setMeta(EMPTY_META); live.current.meta = EMPTY_META; setNote("");
  }
  /**
   * 단체 공간을 만들고 처음 맞춘다. 암호를 적었으면 암호로 잠근 공간을 만든다.
   * 열쇠가 링크와 암호 둘로 만들어져, 링크만으로는 열 수 없다. onMade는 열쇠가 만들어진 직후에 부른다.
   */
  async function create(pass: string, onMade?: () => void) {
    const ws = pass.trim() ? await newLockedWorkspace(pass) : newWorkspace();
    onMade?.();
    keepMeta({ ...EMPTY_META, ws, sharedAt: new Date().toISOString() });
    await doSync(ws);
  }
  /** 암호로 잠근 초대: 암호로 열쇠를 만들고, 그 열쇠로 서버의 기록이 풀리는지 확인한다. */
  async function checkInvite(invite: Workspace, pass: string) {
    const ws = await unlockInvite(invite, pass);
    return { ws, opened: await canOpen(ws, httpApi()) };
  }
  /** 이 기기를 그 단체 공간에 잇는다. 앞의 연결 정보는 버린다. */
  const join = (ws: Workspace) => keepMeta({ ...EMPTY_META, ws });
  /** 지운 기록이 다른 기기에서 되살아나지 않도록 삭제 기록을 남긴다. 단체 공간을 쓰지 않으면 아무것도 하지 않는다. */
  const bury = (ids: string[]) => {
    if (!live.current.meta.ws) return;
    const at = stampNow();
    keepMeta({ ...live.current.meta, tombstones: { ...live.current.meta.tombstones, ...Object.fromEntries(ids.map((id) => [id, at])) } });
  };
  /**
   * 복구 지점에 담겨 있던 연결과 동기화 상태로 되돌린다. 그때 연결이 없었으면 끊는다.
   * 지금도 같은 단체 공간에 이어져 있으면(연결을 끊지 않는 백업 가져오기) 지금 것이 더 새로우므로 그대로 둔다.
   */
  const relink = (m: SyncMeta | null) => {
    if (!m?.ws) return leave();
    if (live.current.meta.ws?.id === m.ws.id) return;
    keepMeta(m); setNote("");
  };
  const inviteLink = meta.ws && typeof window !== "undefined" ? `${window.location.origin}/app#${inviteCode(meta.ws)}` : "";

  return {
    meta, ws: meta.ws, syncing, note, setNote, syncCount, viewerLink, inviteLink,
    load, create, checkInvite, join, leave, relink, sync: doSync, bury, stampNow,
    /** 비동기 코드가 읽는 지금 연결 */
    latest: () => live.current.meta,
    /** 마지막으로 맞추기 시작한 뒤 지난 시간(ms) */
    sinceSync: () => Date.now() - lastSyncAt.current,
  };
}
export type WorkspaceModule = ReturnType<typeof useWorkspace>;
