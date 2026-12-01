// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 내용이 채워진 지출 추가 링크(/app#add?…) 읽기와 만들기.
 */
import { describe, expect, it } from "vitest";
import { parsePrefill, prefillFields, prefillHash } from "@/lib/prefill";

describe("지출 추가 링크", () => {
  it("주소의 내용을 칸으로 읽는다", () => {
    const hash = "#add?date=2026-11-18&amount=26400&item=" + encodeURIComponent("행사 다과") + "&merchant=" + encodeURIComponent("다온마트") + "&purpose=" + encodeURIComponent("워크숍 다과 구매")
      + "&project=" + encodeURIComponent("자원봉사자 워크숍") + "&category=" + encodeURIComponent("회의비") + "&pay=personal&payer=" + encodeURIComponent("김총무") + "&memo=" + encodeURIComponent("간식 샀어요");
    expect(parsePrefill(hash)).toEqual({
      date: "2026-11-18", amount: 26400, item: "행사 다과", merchant: "다온마트", purpose: "워크숍 다과 구매",
      project: "자원봉사자 워크숍", budgetCategory: "회의비", paymentMethod: "personal", payer: "김총무", memo: "간식 샀어요",
    });
  });

  it("지출 추가 링크가 아니면 읽지 않는다. 초대 링크와 헷갈리지 않는다", () => {
    for (const hash of ["", "#", "#join=AAAA.BBBB", "#address?amount=1", "#approver", "#adding"]) expect(parsePrefill(hash), hash).toBeNull();
  });

  it("내용 없이 #add만 와도 빈 지출 추가 화면을 연다", () => {
    expect(parsePrefill("#add")).toEqual({});
    expect(parsePrefill("#add?")).toEqual({});
  });

  it("날짜와 금액을 여러 표기로 받는다", () => {
    expect(parsePrefill("#add?date=2026.11.8&amount=" + encodeURIComponent("26,400원"))).toEqual({ date: "2026-11-08", amount: 26400 });
    expect(parsePrefill("#add?date=20261118")).toEqual({ date: "2026-11-18" });
  });

  it("쓸 수 없는 값은 그 칸만 버린다: 없는 날짜, 0원, 환불(음수), 모르는 결제 방식", () => {
    expect(parsePrefill("#add?date=2026-02-30&amount=0&pay=bitcoin&item=" + encodeURIComponent("인쇄물"))).toEqual({ item: "인쇄물" });
    expect(parsePrefill("#add?amount=-5000")).toEqual({});
    expect(parsePrefill("#add?date=" + encodeURIComponent("어제"))).toEqual({});
  });

  it("결제 방식을 한국어 이름으로도 받는다", () => {
    for (const [word, pay] of [["조직카드", "org_card"], ["계좌이체", "transfer"], ["개인 선결제", "personal"], ["현금", "cash"], ["ORG-CARD", "org_card"]]) {
      expect(parsePrefill("#add?pay=" + encodeURIComponent(word))?.paymentMethod, word).toBe(pay);
    }
  });

  it("긴 글은 줄이고, 줄바꿈과 제어 문자는 지운다", () => {
    const p = parsePrefill("#add?item=" + encodeURIComponent("가".repeat(500)) + "&memo=" + encodeURIComponent("첫 줄\n둘째 줄\u0007") + "&payer=" + encodeURIComponent("   "))!;
    expect(p.item).toHaveLength(100);
    expect(p.memo).toBe("첫 줄 둘째 줄");
    expect(p.payer).toBeUndefined();
  });

  it("만든 링크를 다시 읽으면 같은 내용이다. 메모는 기록의 칸으로 치지 않는다", () => {
    const p = { date: "2026-11-18", amount: 18000, item: "안내문 인쇄 & 제본", merchant: "한빛인쇄 #2", paymentMethod: "transfer" as const, memo: "급한 건" };
    expect(parsePrefill(prefillHash(p))).toEqual(p);
    expect(prefillHash({})).toBe("#add");
    expect(prefillFields(p)).toEqual(["date", "amount", "item", "merchant", "paymentMethod"]);
  });
});
