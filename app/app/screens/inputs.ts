// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 화면 입력값 보관. 화면을 떠났다 돌아와도 남아야 하는 입력값을 화면 밖(틀)에 둔다.
 *
 * 화면을 나누기 전에는 모든 입력값이 한 컴포넌트에 있어서, 목록의 찾기 글자나 여러 장 올리기의 사진 목록,
 * 보고서의 공유 선택이 다른 화면에 다녀와도 남았다. 그 동작을 지키려고 화면 컴포넌트가 아니라 여기에 둔다.
 * "지금 다루는 지출"(cur)은 상세·지출 추가 화면이 함께 본다.
 *
 * 규칙도 문구도 없다. 값과 값을 바꾸는 함수뿐이다.
 */
"use client";

import { useRef, useState } from "react";
import type { Box } from "@/lib/mask";
import { ATTACH_LABELS } from "@/lib/photos";
import type { RestoreReason } from "@/lib/restore";
import type { Route } from "@/lib/route";
import { NO_FILTER, type ListFilter } from "@/lib/search";
import { newExpense } from "@/lib/status";
import type { Workspace } from "@/lib/sync-crypto";
import type { Attachment, Expense } from "@/lib/types";
import type { BulkItem, Step } from "../state/types";

/**
 * 방금 한 일을 되돌릴 자료. 알림 띠의 "되돌리기"가 쓴다. 화면을 옮기거나 다른 변경을 하면 버린다.
 * mark는 그 일을 한 직후의 변경 횟수(records.edits)다. 그 뒤로 기록이 또 바뀌었으면 띠를 보이지 않는다.
 */
export type Undo =
  /** 지운 기록 한 건. keys는 띠가 떠 있는 동안 지우기를 미뤄 둔 원본 사진 이름 */
  | { kind: "delete"; expense: Expense; keys: string[]; mark: number }
  /** 뗀 자료 한 장. index는 붙어 있던 자리, key는 지우기를 미뤄 둔 원본 사진 이름 */
  | { kind: "detach"; expenseId: string; attachment: Attachment; index: number; key: string; mark: number }
  /** 통째로 바꾼 직후. 되돌리는 것은 복구 지점이다. title은 띠의 문구, count는 바꾸기 전 기록 건수 */
  | { kind: "replace"; reason: RestoreReason; title: string; count: number; mark: number };
/** 가져오려고 읽어 둔 백업 파일. 확인하기 전에는 아무것도 바꾸지 않는다 */
export interface ImportAsk { name: string; exportedAt: string; org: string; expenses: any[]; settings: import("@/lib/settings").Settings; originals: Record<string, string> }

export function useScreenInputs() {
  /* 소개·참여 */
  const [draft, setDraft] = useState({ org: "", submitter: "", approver: "", project: "", funder: "" });
  /** 더 만든 공간을 시작할 때: 여러 사람과 함께 쓸지 (초대 링크를 바로 만든다), 혼자 쓸지 */
  const [startShared, setStartShared] = useState("shared");
  /** 초대 링크로 들어와 참여를 기다리는 단체 공간 */
  const [joinWs, setJoinWs] = useState<Workspace | null>(null);
  // 단체 공간 암호: 만들 때 정하는 암호, 참여할 때 넣는 암호. 기기 밖으로 나가지 않고 저장하지도 않는다.
  const [wsPass, setWsPass] = useState("");
  const [wsPassErr, setWsPassErr] = useState("");
  const [joinPass, setJoinPass] = useState("");
  const [joining, setJoining] = useState(false);

  /* 목록 */
  // 목록에서 찾기와 거르기
  const [filter, setFilter] = useState<ListFilter>(NO_FILTER);

  /* 목록·상세의 알림 띠 */
  const [undo, setUndo] = useState<Undo | null>(null);

  /* 상세 */
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** 떼기를 한 번 누른 자료의 id. 한 번 더 눌러야 뗀다 */
  const [confirmDetach, setConfirmDetach] = useState<string | null>(null);
  // 승인하는 사람이 되돌릴 때 적는 사유
  const [returnReason, setReturnReason] = useState("");

  /* 검토 */
  /** 방금 문안을 복사한 요청의 id */
  const [copied, setCopied] = useState("");

  /* 결산보고서 */
  // 사업 마감: 마감하거나 풀기 전에 한 번 더 묻는다
  const [confirmClosing, setConfirmClosing] = useState(false);
  const [share, setShare] = useState({ rows: "rows", names: "hide", link: "", note: "" });

  /* 설정 */
  const [newProject, setNewProject] = useState("");
  // 설정의 예산 칸: 새 예산 항목 이름
  const [newBudgetCat, setNewBudgetCat] = useState("");
  const [confirmLeave, setConfirmLeave] = useState(false);
  /** 지우기를 한 번 누른 공간의 자리 이름. 한 번 더 눌러야 지운다 */
  const [confirmDrop, setConfirmDrop] = useState<string | null>(null);
  const [spaceNote, setSpaceNote] = useState("");
  /** 위험한 작업 카드: 접힘, 펼침, 또는 확인을 기다리는 동작 */
  const [danger, setDanger] = useState<"closed" | "open" | "start-over" | "demo">("closed");
  const [importAsk, setImportAsk] = useState<ImportAsk | null>(null);
  /** 설정에서 만든 사업별·거래처별 공유 링크 */
  const [scopeShare, setScopeShare] = useState({ kind: "", name: "", link: "", note: "" });

  /* 여러 장 한꺼번에 올리기 */
  const [bulk, setBulk] = useState<BulkItem[]>([]);
  const [bulkMemo, setBulkMemo] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMask, setBulkMask] = useState<string | null>(null);

  /* 지금 다루는 지출과 지출 추가 흐름 */
  const [step, setStep] = useState<Step>("upload");
  const [cur, setCur] = useState<Expense>(() => newExpense({ id: "blank" }));
  const [editing, setEditing] = useState(false);
  /** 온 곳. 지출 추가 화면을 그만두거나 저장한 뒤 돌아갈 화면 */
  const [origin, setOrigin] = useState<Route>({ view: "list" });
  /** 그만두기를 눌러 적던 내용을 어떻게 할지 묻는 중인지 */
  const [leaveAsk, setLeaveAsk] = useState(false);
  const [memo, setMemo] = useState("");
  const [raw, setRaw] = useState<string | null>(null);
  /** 지출 추가 링크로 들어와 지금 화면에 채워 둔 칸의 수. 링크로 들어온 것이 아니면 null */
  const [prefilled, setPrefilled] = useState<number | null>(null);
  // 금액을 아직 넣지 않았을 때 "환불"을 골라 둔 상태
  const [refundMode, setRefundMode] = useState(false);
  // PDF를 올렸을 때: 아직 붙이지 않은 나머지 쪽과, 지금 보고 있는 쪽 번호
  const [morePages, setMorePages] = useState<string[]>([]);
  const [pdfPage, setPdfPage] = useState<{ no: number; total: number } | null>(null);
  // 지출에 함께 묶을 자료의 종류 (attach 단계)
  const [attLabel, setAttLabel] = useState(ATTACH_LABELS[0]);
  const [boxes, setBoxes] = useState<Box[]>([]);
  // PDF 쪽마다 미리 제안된 가림 상자 (쪽 그림 → 상자). 그 쪽을 화면에 올릴 때 상자로 깔아 준다.
  const pdfBoxes = useRef(new Map<string, Box[]>());
  const autoBoxes = (page: string | null | undefined): Box[] => (page ? pdfBoxes.current.get(page) ?? [] : []);
  const keepPdfBoxes = (pages: string[], all: Box[][]) => pages.forEach((pg, i) => pdfBoxes.current.set(pg, all[i] ?? []));

  return {
    draft, setDraft, startShared, setStartShared, joinWs, setJoinWs, wsPass, setWsPass, wsPassErr, setWsPassErr, joinPass, setJoinPass, joining, setJoining,
    filter, setFilter,
    undo, setUndo,
    confirmDelete, setConfirmDelete, confirmDetach, setConfirmDetach, returnReason, setReturnReason,
    copied, setCopied,
    confirmClosing, setConfirmClosing, share, setShare,
    newProject, setNewProject, newBudgetCat, setNewBudgetCat, confirmLeave, setConfirmLeave, confirmDrop, setConfirmDrop, spaceNote, setSpaceNote, scopeShare, setScopeShare,
    danger, setDanger, importAsk, setImportAsk,
    bulk, setBulk, bulkMemo, setBulkMemo, bulkBusy, setBulkBusy, bulkMask, setBulkMask,
    step, setStep, cur, setCur, editing, setEditing, origin, setOrigin, leaveAsk, setLeaveAsk, memo, setMemo, raw, setRaw, prefilled, setPrefilled, refundMode, setRefundMode,
    morePages, setMorePages, pdfPage, setPdfPage, attLabel, setAttLabel, boxes, setBoxes, autoBoxes, keepPdfBoxes,
  };
}
export type ScreenInputs = ReturnType<typeof useScreenInputs>;
