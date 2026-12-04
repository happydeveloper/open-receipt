// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 출력. 기본은 사람이 읽는 줄이고, --json이면 표준 출력에는 기계가 읽는 JSON만 낸다.
 *
 *   item(obj, 줄)      여러 건 가운데 한 건. --json이면 한 줄에 JSON 하나 (NDJSON)
 *   result(obj, 줄…)   명령의 결과. --json이면 마지막 줄의 JSON 하나
 *   note(줄)           진행 안내. --json이면 표준 오류로 간다
 *   warn(줄)           경고. 언제나 표준 오류로 간다
 *
 * 종료 코드: 0 성공, 1 일부 실패, 2 사용법 오류, 3 서버·네트워크, 4 잠금·권한으로 막힘.
 */
import { STATUS_LABEL, type Expense } from "@/lib/types";
import { evidenceMissing, openItems } from "@/lib/status";
import { hasPhoto } from "@/lib/photos";

export const EXIT = { ok: 0, partial: 1, usage: 2, network: 3, blocked: 4 } as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export class Out {
  constructor(readonly json: boolean, readonly quiet = false) {}
  item(obj: object, line: string) { process.stdout.write(this.json ? `${JSON.stringify(obj)}\n` : `${line}\n`); }
  result(obj: object, ...lines: string[]) { process.stdout.write(this.json ? `${JSON.stringify(obj)}\n` : lines.filter((l) => l !== "").map((l) => `${l}\n`).join("")); }
  note(line: string) { if (this.quiet) return; (this.json ? process.stderr : process.stdout).write(`${line}\n`); }
  warn(line: string) { process.stderr.write(`주의: ${line}\n`); }
  error(line: string) { process.stderr.write(`오류: ${line}\n`); }
}

export const won = (n: number | null | undefined) => `${(n ?? 0).toLocaleString("ko-KR")}원`;

/** 사진을 뺀 기록 한 건. --json 출력과 사람이 읽는 줄이 함께 쓴다. */
export function brief(e: Expense, dup = false) {
  return {
    id: e.id, date: e.date, item: e.item, amount: e.amount, merchant: e.merchant, purpose: e.purpose, project: e.project, budgetCategory: e.budgetCategory,
    paymentMethod: e.paymentMethod, payer: e.payer, reimbursement: e.reimbursement,
    status: e.status, statusLabel: STATUS_LABEL[e.status], confirmed: e.confirmed,
    submittedBy: e.submittedBy, approvedBy: e.approvedBy ?? null, approvedAt: e.approvedAt ?? null,
    returned: e.returned ? { by: e.returned.by, reason: e.returned.reason, at: e.returned.at } : null,
    evidence: { kind: e.evidence.kind, hasImage: hasPhoto(e.evidence.image), original: !!e.evidence.original, altType: e.evidence.altType ?? null, reason: e.evidence.reason ?? null, docType: e.evidence.docType ?? null, attachments: (e.evidence.extra ?? []).map((a) => ({ id: a.id, label: a.label, hasImage: hasPhoto(a.image) })), missing: evidenceMissing(e) },
    summary: e.summary, aiDrafted: e.aiDrafted, openItems: openItems(e).map((o) => o.text), duplicate: dup, updatedAt: e.updatedAt ?? null,
  };
}
/** 목록의 한 줄 */
export const line = (e: Expense, dup = false) =>
  `${e.id}  ${e.date || "날짜 없음"}  ${won(e.amount).padStart(10)}  ${STATUS_LABEL[e.status]}  ${e.item || "항목 미입력"}${e.project ? ` · ${e.project}` : ""}${e.submittedBy ? ` · ${e.submittedBy}` : ""}${dup ? " · 중복 확인" : ""}`;
