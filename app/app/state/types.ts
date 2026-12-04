// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 앱 화면(/app)의 틀, 화면, 상태 모듈이 함께 쓰는 형식.
 */
import type { Box } from "@/lib/mask";

/** 화면 이름. 틀(app/app/page.tsx)이 이 값으로 화면을 고른다. */
export type View = "intro" | "list" | "add" | "bulk" | "review" | "report" | "detail" | "settings";
/** 지출 추가 화면의 단계 */
export type Step = "upload" | "alt" | "mask" | "agent" | "edit" | "saved" | "attach";
/** 에이전트 실행 한 번의 진행 상태 */
export type Phase = "idle" | "running" | "ask" | "done" | "error";
export interface AgentStep { tool: string; label: string; detail?: string }
export interface AgentQuestion { field: string; text: string }
export interface CloseResult { briefing: string; requests: { id: string; item: string; amount: number; to: string; message: string }[] }
/** 여러 장 올리기의 사진 한 장 */
export interface BulkItem { id: string; name: string; raw: string; boxes: Box[]; state: "ready" | "running" | "done" | "error"; note: string }
