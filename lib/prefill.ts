// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 내용이 채워진 지출 추가 링크. 다른 도구나 AI 비서가 주소 하나만 열면 지출 추가 화면이 받은 내용으로 열린다.
 *
 *   /app#add?date=2026-11-18&amount=26400&item=행사 다과&merchant=다온마트&pay=personal&payer=김총무
 *
 * - 내용은 주소의 # 뒤에 둔다. # 뒤는 서버로 가지 않아 접속 기록이나 방문 통계에 남지 않는다 (초대 링크와 같은 방식).
 * - 링크는 화면을 채울 뿐 저장하지 않는다. 영수증을 올리고 내용을 확정하는 것은 사람이다.
 * - 받은 값은 "초안"으로 표시한다 (Expense.aiDrafted). 영수증을 올리면 에이전트가 영수증대로 바로잡을 수 있다.
 * - 환불(음수 금액)은 받지 않는다. 환불은 사람만 넣는다 (lib/draft.ts와 같은 규칙).
 */
import { normalizeAmount } from "./draft";
import type { PaymentMethod } from "./types";

/** 링크로 받을 수 있는 칸. 이름은 Expense의 칸 이름과 같다. */
export interface Prefill {
  date?: string;
  amount?: number;
  item?: string;
  merchant?: string;
  purpose?: string;
  project?: string;
  budgetCategory?: string;
  paymentMethod?: PaymentMethod;
  payer?: string;
  /** 지출 추가 화면의 메모. 에이전트에게 함께 전한다 */
  memo?: string;
}

/** 주소에 쓰는 이름 → 칸. 글로 받는 칸만 */
const TEXT_PARAMS = { item: "item", merchant: "merchant", purpose: "purpose", project: "project", category: "budgetCategory", payer: "payer", memo: "memo" } as const;
const MAX_TEXT = 100;
const MAX_MEMO = 300;

/** 결제 방식으로 알아듣는 말. 칸 값 그대로, 한국어 이름, 흔한 영어 표현 */
const PAY_WORDS: Record<string, PaymentMethod> = {
  org_card: "org_card", 조직카드: "org_card", 법인카드: "org_card", 단체카드: "org_card", card: "org_card",
  transfer: "transfer", 계좌이체: "transfer", 이체: "transfer",
  personal: "personal", 개인선결제: "personal", 개인: "personal", 개인카드: "personal",
  cash: "cash", 현금: "cash",
};

/** 줄바꿈과 제어 문자를 지우고 길이를 줄인다. */
function clean(v: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** 2026-11-18, 2026.11.18, 2026/11/18, 20261118 → 2026-11-18. 없는 날짜면 "". */
function normalizeDate(v: string): string {
  const m = v.trim().match(/^(\d{4})[-./]?(\d{1,2})[-./]?(\d{1,2})$/);
  if (!m) return "";
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return "";
  return `${m[1]}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * 주소의 # 부분을 읽는다. 지출 추가 링크가 아니면 null.
 * 쓸 수 없는 값(없는 날짜, 0원, 모르는 결제 방식)은 그 칸만 버린다. 칸이 하나도 없어도 빈 지출 추가 화면을 연다.
 */
export function parsePrefill(hash: string): Prefill | null {
  const m = hash.match(/^#?add(?:\?(.*))?$/s);
  if (!m) return null;
  const q = new URLSearchParams(m[1] ?? "");
  const out: Prefill = {};
  const date = normalizeDate(q.get("date") ?? "");
  if (date) out.date = date;
  const amount = normalizeAmount(q.get("amount") ?? "");
  if (amount !== null && !/^\s*[-−]/.test(q.get("amount") ?? "")) out.amount = amount;
  for (const [param, field] of Object.entries(TEXT_PARAMS) as [keyof typeof TEXT_PARAMS, (typeof TEXT_PARAMS)[keyof typeof TEXT_PARAMS]][]) {
    const v = clean(q.get(param) ?? "", field === "memo" ? MAX_MEMO : MAX_TEXT);
    if (v) out[field] = v;
  }
  const pay = PAY_WORDS[(q.get("pay") ?? "").trim().toLowerCase().replace(/-/g, "_").replace(/\s+/g, "")];
  if (pay) out.paymentMethod = pay;
  return out;
}

/** 지출 기록에 들어가는 칸 (메모는 기록이 아니라 에이전트에게 전하는 말이라 뺀다) */
export function prefillFields(p: Prefill): Exclude<keyof Prefill, "memo">[] {
  return (Object.keys(p) as (keyof Prefill)[]).filter((k): k is Exclude<keyof Prefill, "memo"> => k !== "memo");
}

/** 지출 추가 링크의 # 부분을 만든다. parsePrefill로 다시 읽으면 같은 내용이 나온다. */
export function prefillHash(p: Prefill): string {
  const q = new URLSearchParams();
  if (p.date) q.set("date", p.date);
  if (p.amount != null) q.set("amount", String(p.amount));
  for (const [param, field] of Object.entries(TEXT_PARAMS)) {
    const v = p[field as keyof Prefill];
    if (typeof v === "string" && v) q.set(param, v);
  }
  if (p.paymentMethod) q.set("pay", p.paymentMethod);
  const s = q.toString();
  return s ? `#add?${s}` : "#add";
}
