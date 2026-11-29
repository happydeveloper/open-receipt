import { applyAgentRecord } from "@/lib/flow";
import { approvalBlock, approveExpense, attachEvidence, confirmExpense, deriveStatus, detachEvidence, missingFields, newExpense, openItems, reconfirmExpense, reopenForEdit, returnExpense, withStatus } from "@/lib/status";
import type { Expense } from "@/lib/types";
import { expect } from "vitest";
import type { Adapter } from "../helpers/machine";

/** 지출 기록 한 건. 아직 없으면 born이 false, 지웠으면 e가 null이다. */
export interface Box { born: boolean; e: Expense | null }

const IMG = "data:image/jpeg;base64,AAAA";
const FULL = { date: "2026-11-18", amount: 26400, item: "행사 다과", project: "워크숍", paymentMethod: "personal" as const };
const ATT = { id: "a1", label: "거래명세서", image: IMG };
const box = (e: Expense | null): Box => ({ born: true, e });
const on = (f: (e: Expense) => Expense) => (b: Box): Box => box(f(b.e!));

export const fixtures = {
  none: (): Box => ({ born: false, e: null }),
  /** 영수증은 있고 필수 정보도 있지만 확정 전 */
  draft: () => box(newExpense({ id: "e1", ...FULL, evidence: { kind: "receipt", image: IMG } })),
  /** 영수증만 있고 필수 정보가 비어 있음 */
  draftEmpty: () => box(newExpense({ id: "e1", evidence: { kind: "receipt", image: IMG } })),
  pending: () => box(confirmExpense(fixtures.draft().e!, "김다온")),
  done: () => box(approveExpense(fixtures.pending().e!, "박대표", "2026-11-20T00:00:00.000Z")),
  /** 증빙 없이 확정 전 */
  needs: () => box(newExpense({ id: "e1", ...FULL })),
  /** 증빙 없이 확정까지 한 기록 (검토 목록의 "보완") */
  needsConfirmed: () => box(confirmExpense(newExpense({ id: "e1", ...FULL }), "김다온")),
  /** 영수증 없이 거래명세서 한 장만 붙은 기록 (온라인 구매) */
  onlyExtra: {
    draft: () => box(newExpense({ id: "e1", ...FULL, evidence: { kind: "none", extra: [ATT] } })),
    pending: () => box(confirmExpense(fixtures.onlyExtra.draft().e!, "김다온")),
    done: () => box(approveExpense(fixtures.onlyExtra.pending().e!, "박대표", "2026-11-20T00:00:00.000Z")),
  },
  /** 영수증에 거래명세서까지 붙여 승인받은 기록 */
  doneWithExtra: () => box(approveExpense(confirmExpense(newExpense({ id: "e1", ...FULL, evidence: { kind: "receipt", image: IMG, extra: [ATT] } }), "김다온"), "박대표", "2026-11-20T00:00:00.000Z")),
};

export const events = {
  attach: on((e) => withStatus({ ...e, evidence: { kind: "receipt", image: IMG } })),
  /** 영수증 대신 사유를 적은 대체 증빙 */
  attach_alt: on((e) => withStatus({ ...e, evidence: { kind: "alternative", altType: "사유서", reason: "현장 현금 결제로 영수증 미발급" } })),
  confirm: on((e) => confirmExpense(e, "김다온")),
  approve: on((e) => approveExpense(e, "박대표", "2026-11-21T00:00:00.000Z")),
  edit: on(reopenForEdit),
  return: on((e) => returnExpense(e, "박대표", "참석 인원을 적어 주세요", "2026-11-21T00:00:00.000Z")),
  return_blank: on((e) => returnExpense(e, "박대표", "   ")),
  attach_more: on((e) => attachEvidence(e, { id: "a2", label: "견적서", image: IMG }, "김다온", "2026-11-22T00:00:00.000Z")),
  /** 붙어 있던 거래명세서를 뗀다 */
  detach: on((e) => detachEvidence(e, ATT.id, "김다온", "2026-11-22T00:00:00.000Z")),
  agent: on((e) => applyAgentRecord(e, { merchant: "○○마트", budgetCategory: "회의·행사비" }, ["merchant", "budgetCategory"], "워크숍 다과 구매.")),
  delete: (b: Box): Box => box([b.e!].filter((x) => x.id !== b.e!.id)[0] ?? null),
};

let starts = 0;
const same = (before: Box, after: Box) => expect(after.e).toEqual(before.e);

export const expenseAdapter: Adapter<Box> = {
  stateOf(b) {
    if (!b.born) return "start";
    if (!b.e) return "deleted";
    // 기록에 적힌 상태는 언제나 계산한 상태와 같아야 한다.
    expect(b.e.status).toBe(deriveStatus(b.e));
    return b.e.status;
  },
  cases: {
    "exp-new:create_receipt": { given: fixtures.none, when: () => fixtures.draftEmpty(), then: (_, a) => expect(openItems(a.e!).map((o) => o.code)).toEqual(["fields"]) },
    "exp-new-none:create_none": { given: fixtures.none, when: () => box(newExpense({ id: "e1" })), then: (_, a) => expect(openItems(a.e!)[0].code).toBe("evidence") },
    "exp-attach:attach": { given: fixtures.needs, when: events.attach, then: (_, a) => expect(a.e!.confirmed).toBe(false) },
    "exp-fix:attach": {
      given: fixtures.needsConfirmed, when: events.attach_alt,
      then: (_, a) => expect(openItems(a.e!).map((o) => o.code)).toEqual(["approval"]),
    },
    "exp-confirm:confirm": { given: fixtures.draft, when: events.confirm, then: (_, a) => { expect(a.e!.confirmed).toBe(true); expect(a.e!.submittedBy).toBe("김다온"); } },
    "exp-reopen:edit": { given: fixtures.pending, when: events.edit, then: (_, a) => expect(a.e!.confirmed).toBe(false) },
    "exp-reopen:return": {
      given: fixtures.pending, when: events.return,
      then: (_, a) => {
        expect(a.e!.returned).toMatchObject({ by: "박대표", reason: "참석 인원을 적어 주세요" });
        expect(openItems(a.e!).find((o) => o.code === "returned")?.text).toContain("참석 인원을 적어 주세요");
        // 고쳐서 다시 확정하면 되돌림 표시가 사라지고 다시 승인 대기가 된다.
        const again = confirmExpense(a.e!, "김다온");
        expect(again.status).toBe("pending_approval");
        expect(again.returned).toBeUndefined();
      },
    },
    "exp-unapprove:attach_more": { given: fixtures.done, when: events.attach_more, then: (_, a) => { expect(a.e!.approvedBy).toBeUndefined(); expect(a.e!.log?.at(-1)?.text).toContain("붙여 승인이 풀렸습니다"); } },
    "exp-unapprove:detach_one": { given: fixtures.doneWithExtra, when: events.detach, then: (_, a) => { expect(a.e!.approvedBy).toBeUndefined(); expect(a.e!.log?.at(-1)?.text).toContain("떼어 승인이 풀렸습니다"); } },
    "exp-detach:detach_all:draft": { given: fixtures.onlyExtra.draft, when: events.detach },
    "exp-detach:detach_all:pending_approval": { given: fixtures.onlyExtra.pending, when: events.detach },
    "exp-detach:detach_all:done": { given: fixtures.onlyExtra.done, when: events.detach, then: (_, a) => expect(a.e!.approvedBy).toBeUndefined() },
    "exp-detach:detach_all:needs_evidence": { given: fixtures.needs, when: events.detach, then: (b, a) => expect(a.e).toBe(b.e) },
    "exp-approve:approve": {
      given: fixtures.pending, when: events.approve,
      then: (_, a) => { expect(a.e!.approvedBy).toBe("박대표"); expect(a.e!.log?.at(-1)?.text).toBe("승인했습니다"); expect(openItems(a.e!)).toEqual([]); },
    },
    "exp-reopen-done:edit": {
      given: fixtures.done, when: events.edit,
      then: (b, a) => {
        expect(a.e!.approvedBy).toBeUndefined();
        expect(a.e!.approvedAt).toBeUndefined();
        // 다시 확정하면 승인이 풀렸다는 이력이 남고, 다시 승인받아야 한다.
        const again = reconfirmExpense(a.e!, "김다온", b.e!, "2026-11-22T00:00:00.000Z");
        expect(again.status).toBe("pending_approval");
        expect(again.log?.at(-1)?.text).toContain("승인이 풀렸습니다");
      },
    },
    "exp-delete:delete:draft": { given: fixtures.draft, when: events.delete },
    "exp-delete:delete:pending_approval": { given: fixtures.pending, when: events.delete },
    "exp-delete:delete:done": { given: fixtures.done, when: events.delete },
    "exp-delete:delete:needs_evidence": { given: fixtures.needs, when: events.delete },
  },
  ignored: [
    { state: "needs_evidence", event: "return", label: "되돌리기 시도", given: fixtures.needsConfirmed, when: events.return, then: same },
    { state: "draft", event: "return", label: "되돌리기 시도", given: fixtures.draft, when: events.return, then: same },
    { state: "draft", event: "attach_more", label: "증빙 자료를 더 붙임", given: fixtures.draft, when: events.attach_more, then: (_, a) => expect(a.e!.evidence.extra).toHaveLength(1) },
    { state: "draft", event: "detach_one", label: "증빙 자료 하나를 뗌 (영수증은 남음)", given: () => box(newExpense({ id: "e1", ...FULL, evidence: { kind: "receipt", image: IMG, extra: [ATT] } })), when: events.detach },
    { state: "pending_approval", event: "return_blank", label: "사유 없이 되돌리기", given: fixtures.pending, when: events.return_blank, then: same },
    { state: "pending_approval", event: "attach_more", label: "증빙 자료를 더 붙임", given: fixtures.pending, when: events.attach_more, then: (_, a) => expect(a.e!.log ?? []).toEqual([]) },
    { state: "pending_approval", event: "detach_one", label: "없는 자료를 떼려 함", given: fixtures.pending, when: events.detach, then: same },
    { state: "done", event: "return", label: "승인한 뒤 되돌리기 시도", given: fixtures.done, when: events.return, then: same },
    { state: "needs_evidence", event: "confirm", label: "증빙 없이 확정", given: fixtures.needs, when: events.confirm, then: (_, a) => expect(a.e!.confirmed).toBe(true) },
    { state: "needs_evidence", event: "approve", label: "승인 시도", given: fixtures.needsConfirmed, when: events.approve, then: same },
    { state: "needs_evidence", event: "edit", label: "수정", given: fixtures.needs, when: events.edit },
    { state: "needs_evidence", event: "agent", label: "에이전트 결과 반영", given: fixtures.needs, when: events.agent, then: (_, a) => expect(a.e!.confirmed).toBe(false) },
    { state: "draft", event: "attach", label: "다른 사진으로 바꿈", given: fixtures.draft, when: events.attach },
    { state: "draft", event: "confirm", label: "필수 정보가 빠진 채 확정", given: fixtures.draftEmpty, when: events.confirm, then: (_, a) => expect(missingFields(a.e!)).toEqual(["일자", "금액", "항목", "사업·행사", "결제 방식"]) },
    { state: "draft", event: "approve", label: "확정 전 승인 시도", given: fixtures.draft, when: events.approve, then: same },
    { state: "draft", event: "edit", label: "수정", given: fixtures.draft, when: events.edit },
    { state: "draft", event: "agent", label: "에이전트 결과 반영", given: fixtures.draft, when: events.agent, then: (_, a) => { expect(a.e!.confirmed).toBe(false); expect(a.e!.aiDrafted).toContain("merchant"); } },
    { state: "pending_approval", event: "attach", label: "다른 사진으로 바꿈", given: fixtures.pending, when: events.attach },
    { state: "pending_approval", event: "confirm", label: "다시 확정", given: fixtures.pending, when: events.confirm },
    { state: "pending_approval", event: "agent", label: "에이전트 결과 반영", given: fixtures.pending, when: events.agent, then: (_, a) => expect(a.e!.approvedBy).toBeUndefined() },
    { state: "done", event: "attach", label: "다른 사진으로 바꿈", given: fixtures.done, when: events.attach },
    { state: "done", event: "confirm", label: "다시 확정", given: fixtures.done, when: events.confirm },
    { state: "done", event: "approve", label: "다시 승인", given: fixtures.done, when: events.approve, then: same },
    { state: "done", event: "agent", label: "에이전트 결과 반영", given: fixtures.done, when: events.agent, then: (b, a) => expect(a.e!.approvedAt).toBe(b.e!.approvedAt) },
  ],
  impossible: {
    "needs_evidence:attach_more": "증빙이 하나도 없을 때 붙이는 것은 '증빙 첨부'다",
    "needs_evidence:detach_one": "뗄 자료가 없다",
  },
  walk: {
    // 영수증을 올려 시작하는 것과 증빙 없이 시작하는 것을 번갈아 한다.
    start: () => (starts++ % 2 ? fixtures.needs() : fixtures.draftEmpty()),
    events: {
      attach: events.attach, attach_alt: events.attach_alt, attach_more: events.attach_more, return: events.return, return_blank: events.return_blank, confirm: events.confirm, approve: events.approve, edit: events.edit, agent: events.agent, delete: events.delete,
      // 필수 정보를 채우거나 비우는 것은 상태도의 조건([필수 정보 있음])을 바꾼다.
      edit_fill: on((e) => withStatus({ ...reopenForEdit(e), ...FULL })),
      edit_clear: on((e) => withStatus({ ...reopenForEdit(e), amount: null })),
      // 증빙을 비우는 것은 새로 시작할 때("영수증이 없어요")만 가능하다.
    },
    steps: 400,
  },
  extra: [
    {
      title: "승인 권한: 혼자 쓰는 기기는 누구나, 단체 공간은 승인자 역할이면서 올린 사람이 아닐 때만 (등록자도 승인 설정을 켜면 누구나)",
      run: () => {
        const e = fixtures.pending().e!; // 올린 사람: 김다온
        const table: [string, { name: string; role: "submitter" | "approver"; shared: boolean }, string | null][] = [
          ["혼자 쓰는 기기", { name: "김다온", role: "submitter", shared: false }, null],
          ["단체 공간의 등록자", { name: "이회계", role: "submitter", shared: true }, "승인자가 승인합니다"],
          ["단체 공간의 승인자", { name: "박대표", role: "approver", shared: true }, null],
          ["자기 지출을 보는 승인자", { name: "김다온", role: "approver", shared: true }, "내가 올린 지출은 다른 승인자가 승인합니다"],
          ["이름 앞뒤에 공백이 있는 같은 사람", { name: " 김다온 ", role: "approver", shared: true }, "내가 올린 지출은 다른 승인자가 승인합니다"],
        ];
        for (const [who, actor, want] of table) expect(approvalBlock(e, actor), who).toBe(want);
        for (const f of [fixtures.draft, fixtures.done, fixtures.needs]) expect(approvalBlock(f().e!, table[2][1])).toBe("승인 대기 상태가 아닙니다");
        // 단체가 "등록자도 승인" 설정을 켜면 등록자도, 자기 지출도 승인할 수 있다.
        for (const [who, actor] of table) expect(approvalBlock(e, actor, { submitterApproves: true }), who).toBeNull();
      },
    },
    {
      title: "금액이 0이거나 비어 있으면 필수 정보가 빠진 것으로 보고, 음수(환불)는 받는다",
      run: () => {
        for (const amount of [0, null, Number.NaN, Number.POSITIVE_INFINITY]) {
          const e = confirmExpense(newExpense({ ...FULL, amount, evidence: { kind: "receipt", image: IMG } }), "김다온");
          expect(e.status, String(amount)).toBe("draft");
          expect(missingFields(e)).toEqual(["금액"]);
        }
        // 음수는 환불이라 금액으로 받는다.
        expect(confirmExpense(newExpense({ ...FULL, amount: -5000, evidence: { kind: "receipt", image: IMG } }), "김다온").status).toBe("pending_approval");
      },
    },
    {
      title: "대체 증빙은 사유가 공백뿐이면 증빙이 없는 것으로 본다",
      run: () => {
        const e = (reason: string) => confirmExpense(newExpense({ ...FULL, evidence: { kind: "alternative", altType: "사유서", reason } }), "김다온");
        expect(e("   ").status).toBe("needs_evidence");
        expect(e("현금 결제").status).toBe("pending_approval");
      },
    },
    {
      title: "변경 이력은 최근 20줄만 남는다",
      run: () => {
        let e = fixtures.pending().e!;
        for (let i = 0; i < 15; i++) {
          const approved = approveExpense(e, "박대표", `2026-11-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`);
          e = reconfirmExpense(reopenForEdit(approved), "김다온", approved, `2026-11-${String(i + 1).padStart(2, "0")}T01:00:00.000Z`);
        }
        expect(e.log).toHaveLength(20);
        expect(e.status).toBe("pending_approval");
      },
    },
  ],
};
