// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 여러 화면이 함께 쓰는 동작. 화면끼리 서로 부르지 않으려고 여기에 모았다.
 *
 *   지출 열기       openDetail(상세) · startAdd(새 지출) · editExisting(수정) · startFix(증빙 보완) · startAttach(자료 붙이기)
 *   지출 추가 링크  holdPrefill로 받아 두었다가, 목록 화면이 열릴 때 내용을 채운 지출 추가 화면을 연다
 *   적던 지출       quitAdd(그만두기) · quitLater · quitDrop · resumeUnsaved(이어서 쓰기) · discardUnsaved(버리기) · draftDone
 *                   화면을 떠나는 길(leaving, pagehide)에서 새 지출을 적던 중이면 이 탭에 남긴다 (설계 D3)
 *   되돌리기        offerUndo(삭제·떼기·통째로 바꾼 직후의 알림 띠) · undoLast · restoreNow(복구 지점으로) · dropOriginals
 *   승인·합치기     approve · runGroup · acceptGroup · applyMerge
 *   통째로 바꾸기   replaceAll(새로 시작·데모로 바꾸기: 복구 지점을 남긴 뒤) · loadDemo(지울 것이 없는 기기) · leaveWorkspace · createWorkspace · exportBackup · removeSpace
 *
 * 한 화면만 쓰는 동작은 그 화면 파일에 있다. 여기 동작도 기록은 records.persist로만 바꾸고,
 * 화면은 nav.go로만 옮긴다. 알림 문구는 화면 쪽인 이 파일과 화면 파일이 정한다.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { isClosed } from "@/lib/closing";
import { groupable, mergeGroup, type GroupProposal } from "@/lib/group";
import { ATTACH_LABELS, slotsOf } from "@/lib/photos";
import { parsePrefill, prefillFields, type Prefill } from "@/lib/prefill";
import { won } from "@/lib/report";
import { DEMO_PROJECT } from "@/lib/seed";
import type { Route } from "@/lib/route";
import { DEMO_SETTINGS, makeBackup } from "@/lib/settings";
import { approvalBlock, approveExpense, attachEvidence, newExpense, reopenForEdit, withStatus, type Actor } from "@/lib/status";
import { resetToSeed } from "@/lib/storage";
import { passwordProblem } from "@/lib/sync-crypto";
import type { Expense } from "@/lib/types";
import { isWorthKeeping, resumeStep, type Unsaved } from "@/lib/unsaved";
import { deviceOriginals, spaceKV } from "../state/device";
import { replaceUrl } from "../state/history";
import { download, makeMaskedImage } from "../state/photo";
import { NO_NAME } from "../state/use-records";
import type { AppState } from "./app";
import type { Undo } from "./inputs";

/** 마감된 사업의 기록을 올리거나 고치려 할 때의 안내 */
export const lockedMsg = (p: string) => `${p} 사업은 마감되어 기록을 올리거나 고칠 수 없습니다. 고치려면 결산보고서 화면에서 마감을 풀어 주세요.`;
/** 기기 저장 공간이 모자라 저장하지 못했을 때의 안내 */
export const STORAGE_FULL = "저장 공간이 부족해 이 기기에 저장하지 못했습니다. 오래된 기록을 내보낸 뒤 정리해 주세요.";

/** 복구 지점을 남기지 못해 통째로 바꾸지 않았을 때의 안내 */
export const NO_POINT = "복구 지점을 남기지 못해 바꾸지 않았습니다. 기기의 저장 공간을 확인한 뒤 다시 시도해 주세요.";
/** 주소가 가리키는 기록이 이 기기에 없을 때의 안내 */
export const MISSING_RECORD = "그 기록이 이 기기에 없어 지출 목록을 열었습니다.";
/** 적던 지출이 남아 있는데 새 지출을 시작하려 할 때의 안내 */
export const UNSAVED_FIRST = "작성하던 지출이 있습니다. 이어서 쓰거나 버린 뒤에 새 지출을 추가해 주세요.";
/** 적던 지출이 무엇이었는지 한 줄로: 항목 · 금액 · 영수증 사진 */
export const draftLine = (d: Pick<Unsaved, "expense" | "hasPhoto">) =>
  [d.expense.item || d.expense.merchant, d.expense.amount != null ? won(d.expense.amount) : "", d.hasPhoto ? "영수증 사진 1장" : ""].filter(Boolean).join(" · ") || "적어 둔 내용";

export function useActions(app: AppState) {
  const { ready, nav, notices, records, workspace, expenseAgent, closeAgent, groupAgent, spaces, restore, unsaved, inputs } = app;
  const { go } = nav;
  const { setErr, setToast } = notices;
  const { list, settings, project, setProject, persist, keep } = records;
  const { meta } = workspace;
  const { setCur, setStep, setEditing, setMemo, setRaw, setBoxes, setMorePages, setPdfPage, setRefundMode, setPrefilled, setAttLabel, setConfirmDelete } = inputs;
  const resetClose = closeAgent.reset;

  const SUBMITTER = settings.submitter || NO_NAME;
  // 승인한 사람으로 기록할 이름. 단체 공간에서는 역할과 관계없이 이 기기를 쓰는 사람 본인이다
  // (등록자가 승인했는데 설정에 적힌 대표 이름으로 남으면 안 된다). 혼자 쓰는 기기에서는 설정에 적은 승인자 이름을 쓴다.
  const APPROVER = (meta.ws || settings.role === "approver" ? settings.submitter : settings.approver) || settings.submitter || "승인자";
  // 단체가 정한 승인 방식
  const POLICY = { submitterApproves: settings.submitterApproves };
  const ME: Actor = { name: settings.submitter, role: settings.role === "approver" ? "approver" : "submitter", shared: !!meta.ws };
  /** 마감된 사업이면 안내 문구를, 아니면 빈 글을 돌려준다. */
  const lockOf = (p: string | undefined) => (p && isClosed(records.latest().settings.closed, p) ? lockedMsg(p) : "");

  /* ---------- 되돌리기 ---------- */
  /** 원본 사진을 보관함에서 지운다. 복구 지점이 가리키는 사진은 복구 지점이 살아 있는 동안 지우지 않는다. */
  const dropOriginals = (keys: string[]) => { for (const k of keys) if (!restore.holds(k)) void deviceOriginals.del(k); };
  // 띠에 걸어 둔 되돌리기. 화면이 바뀌는 것을 듣는 쪽(leaving, pagehide)은 state가 아니라 이 거울을 읽는다.
  const undoNow = useRef<Undo | null>(null);
  undoNow.current = inputs.undo;
  /** 방금 한 일을 되돌릴 수 있게 걸어 둔다. 기록을 바꾼 바로 뒤에 부른다. */
  function offerUndo(u: Undo extends infer U ? (U extends Undo ? Omit<U, "mark"> : never) : never) {
    const next = { ...u, mark: records.latest().edits } as Undo;
    undoNow.current = next; inputs.setUndo(next);
  }
  /** 되돌리기를 거둔다 (화면을 옮겼거나 다른 변경을 했다). 미뤄 둔 원본 사진을 이때 지운다. */
  function expireUndo() {
    const u = undoNow.current;
    if (!u) return;
    undoNow.current = null; inputs.setUndo(null);
    if (u.kind === "delete") dropOriginals(u.keys);
    if (u.kind === "detach") dropOriginals([u.key]);
  }
  // 그 뒤로 기록이 또 바뀌었으면 거둔다.
  useEffect(() => {
    if (inputs.undo && inputs.undo.mark !== records.edits) expireUndo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputs.undo, records.edits]);
  /** 지금 띠에 보일 되돌리기. 없으면 null */
  const undo = inputs.undo && inputs.undo.mark === records.edits ? inputs.undo : null;

  /** 복구 지점으로 되돌린다: 기록·설정·단체 공간 연결이 통째로 바꾸기 전과 같아진다. 목록의 띠와 설정의 백업 카드가 부른다. */
  async function restoreNow() {
    undoNow.current = null; inputs.setUndo(null);
    const info = await restore.restore();
    if (!info) return setToast("되돌릴 복구 지점이 없습니다.");
    const now = records.latest();
    // 보던 사업이 되돌린 기록에 없으면 그때의 첫 사업을 연다.
    if (!now.settings.projects.includes(project) && !now.list.some((e) => e.project === project)) setProject(now.settings.projects[0] ?? now.list[0]?.project ?? project);
    resetClose(); groupAgent.reset(); inputs.setDanger("closed"); inputs.setImportAsk(null);
    go("list"); setToast(`${info.label} 전의 상태로 되돌렸습니다.`);
  }
  /** 띠의 "되돌리기": 지운 기록 한 건, 뗀 자료 한 장, 또는 통째로 바꾼 것을 되돌린다. */
  function undoLast() {
    const u = undo;
    if (!u) return;
    if (u.kind === "replace") return void restoreNow();
    // 미뤄 둔 원본 사진은 지우지 않고 거둔다.
    undoNow.current = null; inputs.setUndo(null);
    const now = records.latest().list;
    if (u.kind === "delete") {
      if (lockOf(u.expense.project)) return setToast(lockOf(u.expense.project));
      if (now.some((x) => x.id === u.expense.id)) return;
      // 새로 들어온 기록으로 보아 새 시각이 찍힌다. 단체 공간에서는 이 시각이 삭제 기록보다 나중이라 다른 기기에서도 되살아난다.
      persist([...now, u.expense]);
      resetClose(); setToast(`${u.expense.item || "기록"} 건을 되돌렸습니다.`);
      return;
    }
    const e = now.find((x) => x.id === u.expenseId);
    if (!e) return setToast("그 사이 기록이 바뀌어 되돌리지 못했습니다.");
    if (lockOf(e.project)) return setToast(lockOf(e.project));
    if (e.evidence.extra?.some((a) => a.id === u.attachment.id)) return;
    // 다시 붙인다. 뗄 때 풀린 승인은 돌아오지 않는다 (승인자가 본 것과 같은 내용인지 보증할 수 없다).
    const back = attachEvidence(e, u.attachment, SUBMITTER);
    const extra = (back.evidence.extra ?? []).filter((a) => a.id !== u.attachment.id);
    extra.splice(Math.min(u.index, extra.length), 0, u.attachment);
    const next = withStatus({ ...back, evidence: { ...back.evidence, extra } });
    persist(now.map((x) => (x.id === next.id ? next : x)));
    resetClose(); setCur(next); setToast(`${u.attachment.label} 자료를 다시 붙였습니다.`);
  }

  /* ---------- 적던 지출 ---------- */
  /** 새 지출을 적는 중인지 (아직 확정도 버리기도 하지 않았다). 이미 있는 기록을 고치거나 자료를 붙이는 동안은 false */
  const drafting = useRef(false);
  /** 지금 화면 값의 거울. 화면이 닫히는 길(pagehide)과 뒤로 가기에서 읽는다. */
  const shown = useRef({ route: nav.route, cur: inputs.cur, memo: inputs.memo, step: inputs.step, boxes: inputs.boxes, raw: inputs.raw, guide: expenseAgent.guide });
  shown.current = { route: nav.route, cur: inputs.cur, memo: inputs.memo, step: inputs.step, boxes: inputs.boxes, raw: inputs.raw, guide: expenseAgent.guide };
  /** 지금 적던 내용. 에이전트가 찾아 둔 확인할 자료도 함께 싣는다. */
  const draftNow = (): Unsaved => {
    const v = shown.current;
    const expense = v.guide.checklist.length ? { ...v.cur, guidance: { query: "", sources: v.guide.sources, checklist: v.guide.checklist, searchedAt: new Date().toISOString() } } : v.cur;
    return { expense, memo: v.memo, step: v.step, boxes: v.boxes, hasPhoto: !!v.raw, origin: { view: "list" }, savedAt: new Date().toISOString() };
  };
  /** 적던 지출을 지운다. 에이전트에 맡기며 보관함에 둔 원본 사진도 지운다 (저장된 기록의 사진이면 두고). */
  function forget(id: string | undefined) {
    unsaved.clear();
    if (id && !records.latest().list.some((x) => x.id === id)) dropOriginals([id]);
  }
  /** 화면이 바뀔 때 틀이 부른다: 걸어 둔 되돌리기를 거두고, 새 지출을 적던 중이면 이 탭에 남긴다. 묻지 않는다. */
  function leaving(to: Route, from: Route) {
    expireUndo();
    if (from.view !== "add" || to.view === "add") return;
    if (drafting.current) { drafting.current = false; unsaved.keep(draftNow()); }
    // 돌고 있던 에이전트 실행은 멈춘다. 이어 쓸 때 다시 맡긴다.
    expenseAgent.reset();
    inputs.setLeaveAsk(false);
  }
  // 새로 고침, 하단 링크, 탭 닫기: 화면이 닫히는 길에서도 남긴다. 기다릴 수 없으므로 사진은 올릴 때 미리 임시 자리에 둔다(아래).
  useEffect(() => {
    const onHide = () => {
      if (shown.current.route === "add" && drafting.current) unsaved.keep(draftNow());
      expireUndo();
    };
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 새 지출에 올린 사진은 고르는 대로 임시 자리에 둔다.
  useEffect(() => {
    if (nav.route !== "add" || !drafting.current) return;
    if (inputs.raw) void unsaved.keepPhoto(inputs.raw);
    else void unsaved.dropPhoto();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav.route, inputs.raw]);

  /** "그만두기": 적은 것이 없으면 바로 온 곳으로, 있으면 어떻게 할지 묻는다. */
  function quitAdd() {
    setErr("");
    if (!isWorthKeeping(draftNow())) { drafting.current = false; forget(inputs.cur.id); return go(inputs.origin); }
    inputs.setLeaveAsk(true); window.scrollTo(0, 0);
  }
  /** "나중에 이어 쓰기": 이 탭에 남기고 온 곳으로 간다. 남기지 못했으면 떠나지 않는다. */
  function quitLater() {
    if (!unsaved.keep(draftNow())) return setErr("이 탭에 남겨 두지 못했습니다. 계속 쓰거나 버리고 나가 주세요.");
    drafting.current = false; go(inputs.origin);
  }
  /** "버리고 나가기": 적던 내용과 사진을 지우고 온 곳으로 간다. */
  function quitDrop() { drafting.current = false; forget(inputs.cur.id); go(inputs.origin); }
  /** 새 지출을 확정했거나 다른 기록의 자료로 붙였다. 적던 지출을 지운다 (원본 사진은 기록의 것이 되었으므로 둔다). */
  function draftDone() { drafting.current = false; unsaved.clear(); }
  /** 목록의 "버리기" */
  function discardUnsaved() { forget(unsaved.peek()?.expense.id); }
  /** 목록의 "이어서 쓰기": 채운 값이 있으면 직접 입력 단계, 사진만 있으면 올리기 단계를 연다. 에이전트 실행은 이어지지 않는다. */
  async function resumeUnsaved() {
    const d = unsaved.peek();
    if (!d) return unsaved.clear();
    const photo = d.hasPhoto ? await unsaved.loadPhoto() : null;
    let e = d.expense;
    let step: "edit" | "upload" = resumeStep(d);
    if (photo && step === "edit" && e.evidence.kind === "receipt") {
      // 에이전트에 맡길 때 가려 두었던 사진이다. 같은 가림 상자로 다시 가려 붙인다.
      try {
        const image = await makeMaskedImage(photo, d.boxes);
        await deviceOriginals.put(e.id, await makeMaskedImage(photo, []));
        e = withStatus({ ...e, evidence: { ...e.evidence, kind: "receipt", image, original: true } });
      } catch { step = "upload"; }
    } else if (photo && step === "edit") {
      // 아직 가릴 부분을 확인하지 않은 사진이다. 가리지 않은 채 붙이지 않고, 올리기 단계에서 다시 이어 간다.
      step = "upload";
    }
    // 사진을 다시 붙이지 못했으면 영수증이 없는 것으로 둔다.
    if (e.evidence.kind === "receipt" && !e.evidence.image) e = withStatus({ ...e, evidence: { kind: "none" } });
    groupAgent.reset();
    setCur(e); setEditing(false); setMemo(d.memo); setRaw(photo); setBoxes(d.boxes); setErr(""); setMorePages([]); setPdfPage(null); setRefundMode((e.amount ?? 0) < 0); setPrefilled(null);
    expenseAgent.reset();
    if (e.guidance?.checklist.length) expenseAgent.rest({ checklist: e.guidance.checklist, sources: e.guidance.sources });
    drafting.current = true; inputs.setOrigin(d.origin ?? { view: "list" }); inputs.setLeaveAsk(false);
    setStep(step); go("add");
  }

  /* ---------- 지출 열기 ---------- */
  function startAdd() {
    // 적던 지출이 남아 있으면 덮지 않는다. 목록의 "작성하던 지출이 있습니다"에서 이어 쓰거나 버린 뒤에 새로 시작한다.
    if (unsaved.peek()) { if (nav.route !== "list") go("list"); return setToast(UNSAVED_FIRST); }
    groupAgent.reset();
    // 사업·행사는 비워 둔다. 에이전트가 지난 기록을 보고 채우거나 묻는다.
    setCur(newExpense({ project: "", submittedBy: SUBMITTER }));
    setEditing(false); setMemo(""); setRaw(null); setBoxes([]); setErr(""); setMorePages([]); setPdfPage(null); setRefundMode(false); setPrefilled(null);
    expenseAgent.reset();
    drafting.current = true; inputs.setOrigin({ view: "list" }); inputs.setLeaveAsk(false);
    setStep("upload"); go("add");
  }
  /**
   * 지출 추가 링크로 받은 내용을 채워 지출 추가 화면을 연다. 저장하지 않는다.
   * 받은 칸은 초안으로 표시해, 영수증을 올리면 에이전트가 영수증대로 바로잡을 수 있고 사람이 고치면 표시가 지워진다.
   */
  function startPrefilled(p: Prefill) {
    // 주소에서 내용을 지운다. 새로 고쳐도 같은 내용이 다시 채워지지 않는다. (화면을 옮기기 전에 지워, 방문 기록의 어느 칸에도 남지 않게 한다.)
    replaceUrl(window.location.pathname + window.location.search);
    startAdd();
    const { memo: note, ...fields } = p;
    const keys = prefillFields(p);
    setCur(newExpense({ project: "", submittedBy: SUBMITTER, ...fields, aiDrafted: keys }));
    setMemo(note ?? "");
    setPrefilled(keys.length);
  }
  // 내용이 채워진 지출 추가 링크(/app#add?…)로 들어왔을 때: 아직 열지 않은 내용
  const prefillWait = useRef<Prefill | null>(null);
  const [prefillTick, setPrefillTick] = useState(0);
  // 앱을 열어 둔 채로 지출 추가 링크를 또 열면 화면이 새로 뜨지 않고 주소의 # 부분만 바뀐다. 그때도 받는다.
  useEffect(() => {
    const onHash = () => {
      const p = parsePrefill(window.location.hash);
      if (p) { prefillWait.current = p; setPrefillTick((n) => n + 1); }
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  /** 적던 지출이 남아 있어 링크로 받은 내용을 아직 열지 못하고 있는지 */
  const [prefillHeld, setPrefillHeld] = useState(false);
  // 목록 화면에 있을 때만 연다. 다른 일을 하는 중이면 끝내고 목록으로 돌아왔을 때 연다.
  // 적던 지출이 남아 있으면 덮지 않고 기다린다. 이어 쓰거나 버린 뒤 목록에서 연다.
  useEffect(() => {
    if (!ready || nav.route !== "list" || !prefillWait.current) return;
    if (unsaved.peek()) return setPrefillHeld(true);
    const p = prefillWait.current;
    prefillWait.current = null;
    setPrefillHeld(false);
    startPrefilled(p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, nav.route, prefillTick, unsaved.kept]);
  /** 앱을 열 때 주소에 있던 지출 추가 링크의 내용을 받아 둔다. 목록 화면이 열릴 때 지출 추가 화면을 연다 (처음 온 사람은 시작한 뒤에). */
  const holdPrefill = (p: Prefill | null) => { prefillWait.current = p; };

  function openDetail(e: Expense) { setCur(e); setConfirmDelete(false); inputs.setConfirmDetach(null); go({ view: "detail", id: e.id }); }
  /** 온 곳을 적어 둔다: 수정과 증빙 보완은 누른 화면(상세 또는 검토)으로 돌아간다. */
  const fromHere = () => { drafting.current = false; inputs.setLeaveAsk(false); inputs.setOrigin(nav.at.view === "add" ? { view: "list" } : nav.at); };
  function editExisting(e: Expense) {
    if (lockOf(e.project)) return setToast(lockOf(e.project));
    fromHere();
    // 고치면 다시 승인받아야 한다.
    setCur(reopenForEdit(e));
    setEditing(false); expenseAgent.rest({ checklist: e.guidance?.checklist ?? [], sources: e.guidance?.sources ?? [] });
    setStep("edit"); go("add");
  }
  function startFix(e: Expense) {
    if (lockOf(e.project)) return setToast(lockOf(e.project));
    fromHere();
    setCur(e); setEditing(true); setErr("");
    setStep("alt"); go("add");
  }
  /** 이미 있는 지출에 거래명세서 같은 자료를 붙이는 화면을 연다. */
  function startAttach(e: Expense) {
    if (lockOf(e.project)) return setToast(lockOf(e.project));
    // 붙이거나 그만두면 그 지출의 상세로 간다.
    drafting.current = false; inputs.setLeaveAsk(false); inputs.setOrigin({ view: "detail", id: e.id });
    setCur(e); setEditing(true); setRaw(null); setBoxes([]); setErr(""); setAttLabel(ATTACH_LABELS[0]); setMorePages([]); setPdfPage(null);
    setStep("attach"); go("add");
  }

  /* ---------- 승인 ---------- */
  function approve(e: Expense) {
    if (lockOf(e.project)) return setToast(lockOf(e.project));
    const block = approvalBlock(e, ME, POLICY);
    if (block) return setToast(`${block}.`);
    persist(list.map((x) => (x.id === e.id ? approveExpense(x, APPROVER, workspace.stampNow()) : x)));
    resetClose();
    setToast(`${e.item} ${won(e.amount ?? 0)}을 승인했습니다.`);
  }

  /* ---------- 같은 거래의 서류 묶기 ---------- */
  /** 이 사업의 서류 가운데 합칠 수 있는 것 (승인 전이고 사진이 있는 기록). */
  const groupPool = () => records.latest().list.filter((e) => e.project === project && groupable(e));
  /** 묶음 에이전트를 돌린다. quiet면 견줄 서류가 없을 때나 실패했을 때 조용히 넘어간다. */
  const runGroup = (quiet = false) => groupAgent.run(groupPool, { quiet, locked: lockOf(project) });
  /** 기록 여러 건을 한 건으로 합쳐 저장한다. 사라지는 기록의 원본 사진은 남는 기록 아래로 옮긴다. */
  async function applyMerge(main: Expense, others: Expense[]) {
    const lock = [main, ...others].map((x) => lockOf(x.project)).find(Boolean);
    if (lock) throw new Error(lock);
    const { merged, removed, moves } = mergeGroup(main, others, SUBMITTER);
    for (const m of moves) {
      const original = await deviceOriginals.get(m.from);
      if (original) await deviceOriginals.put(m.to, original);
      dropOriginals([m.from]);
    }
    const gone = new Set(removed);
    // 다른 기기에서 되살아나지 않도록 삭제 기록을 남긴다.
    workspace.bury(removed);
    const cur2 = records.latest().list;
    persist(cur2.some((x) => x.id === merged.id) ? cur2.filter((x) => !gone.has(x.id)).map((x) => (x.id === merged.id ? merged : x)) : [...cur2.filter((x) => !gone.has(x.id)), merged]);
    resetClose();
    return merged;
  }
  /** 사람이 제안을 받아들였을 때. 그 사이 기록이 바뀌었으면 합치지 않는다. */
  async function acceptGroup(g: GroupProposal) {
    const pool = groupPool();
    const main = pool.find((e) => e.id === g.mainId);
    const others = g.ids.filter((id) => id !== g.mainId).map((id) => pool.find((e) => e.id === id));
    groupAgent.drop(g);
    if (!main || others.some((o) => !o)) return setToast("그 사이 기록이 바뀌어 합치지 못했습니다. 다시 찾아 주세요.");
    try {
      const merged = await applyMerge(main, others as Expense[]);
      setToast(`${merged.item || "지출"} ${won(merged.amount ?? 0)}: 서류 ${g.ids.length}장을 한 건으로 합쳤습니다.`);
    } catch (e: any) { setToast(e.message || "합치지 못했습니다."); }
  }

  /* ---------- 단체 공간, 데모, 백업, 공간 ---------- */
  function leaveWorkspace() {
    workspace.leave();
    inputs.setConfirmLeave(false);
  }
  async function createWorkspace() {
    // 암호를 적었으면 암호로 잠근 공간을 만든다. 열쇠가 링크와 암호 둘로 만들어져, 링크만으로는 열 수 없다.
    const problem = inputs.wsPass.trim() ? passwordProblem(inputs.wsPass) : "";
    if (problem) return inputs.setWsPassErr(problem);
    await workspace.create(inputs.wsPass, () => { inputs.setWsPass(""); inputs.setWsPassErr(""); });
  }
  /** 데모 데이터를 불러온다. 지울 것이 없는 기기(처음 온 기기, 기록이 없는 목록)에서만 쓴다. 묻지 않는다. */
  function loadDemo() {
    leaveWorkspace();
    keep(DEMO_SETTINGS);
    persist(resetToSeed(spaceKV()));
    setProject(DEMO_PROJECT); resetClose(); go("list");
  }
  /**
   * 이 공간의 기록을 통째로 바꾼다 (설정의 "위험한 작업"에서 확인한 뒤). 먼저 복구 지점을 남기고, 남기지 못하면 바꾸지 않는다.
   *   start-over  기록만 비우고 단체 공간 연결을 끊는다. 단체 이름, 내 이름, 사업 목록 같은 설정은 남긴다 (설계 D1)
   *   demo        가상 단체와 가상 지출로 바꾸고 연결을 끊는다
   */
  async function replaceAll(reason: "start-over" | "demo") {
    const before = records.latest().list.length;
    if (!(await restore.keep(reason))) return setErr(NO_POINT);
    inputs.setDanger("closed");
    leaveWorkspace();
    if (reason === "demo") { keep(DEMO_SETTINGS); persist(resetToSeed(spaceKV())); setProject(DEMO_PROJECT); }
    // 사람이 확인하고 비우는 것이므로 마감 잠금을 따지지 않는다. 설정(마감 포함)은 그대로 남는다.
    else persist([], true);
    resetClose(); groupAgent.reset(); go("list");
    offerUndo({ kind: "replace", reason, title: reason === "demo" ? "데모 데이터로 바꿨습니다." : "기록을 비웠습니다.", count: before });
  }
  /** 기록, 설정, 가린 사진, 원본 사진을 한 파일로 내려받는다. 언제 백업했는지도 적어 둔다. */
  async function exportBackup() {
    const originals: Record<string, string> = {};
    for (const s of list.flatMap(slotsOf)) {
      if (!s.original) continue;
      const img = await deviceOriginals.get(s.key);
      if (img) originals[s.key] = img;
    }
    const at = new Date().toISOString();
    download(`열린영수증_백업_${at.slice(0, 10)}.json`, makeBackup(settings, list, at, originals), "application/json");
    records.markBackedUp(at);
    setToast(`백업 파일을 내려받았습니다. 기록 ${list.length}건, 원본 사진 ${Object.keys(originals).length}장이 들어 있습니다.`);
  }
  /** 이 기기에서 공간을 지운다. 지금 열린 공간을 지우면 남은 첫 공간이 열린다. */
  async function removeSpace(slot: string) {
    const out = await spaces.remove(slot);
    if (out === "kept") return;
    inputs.setConfirmDrop(null);
    if (out === "removed") inputs.setSpaceNote("공간을 이 기기에서 지웠습니다.");
  }

  return {
    SUBMITTER, APPROVER, POLICY, ME, lockOf,
    startAdd, holdPrefill, prefillHeld, openDetail, editExisting, startFix, startAttach,
    leaving, quitAdd, quitLater, quitDrop, draftDone, resumeUnsaved, discardUnsaved,
    undo, offerUndo, undoLast, restoreNow, dropOriginals,
    approve, runGroup, applyMerge, acceptGroup,
    leaveWorkspace, createWorkspace, loadDemo, replaceAll, exportBackup, removeSpace,
  };
}
export type Actions = ReturnType<typeof useActions>;
