// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 그만두기, 온 곳으로 돌아가기, 낱개 되돌리기, 적던 지출 (TO-BE R2·R4·R5·D3, 상태 분석서 A8·A12·A13·L1~L9, 화면 이동 T08·T12·T16·T36).
 *
 *  1. 지출 추가의 모든 단계에 "그만두기"가 있다. 적은 것이 없으면 바로 목록으로, 있으면 셋 가운데 고른다.
 *  2. "나중에 이어 쓰기"로 남긴 지출을 목록에서 이어 써 확정한다. 남아 있는 동안 새 지출은 덮지 않는다.
 *  3. 뒤로 가기, 새로 고침, 하단 링크로 떠나도 남는다.
 *  4. 수정의 "취소"는 상세로 돌아가고 기록은 그대로다. 증빙 보완은 온 곳으로 돌아간다.
 *  5. 삭제와 떼기는 직후의 알림 띠에서 되돌린다. 떼기는 먼저 한 번 더 묻는다.
 */
import { expect, test, type Page } from "@playwright/test";
import { askTurn, doneTurn, ndjson } from "./mocks";
import { draw, sheets } from "./papers";

const main = (page: Page) => page.locator("main");
const quit = (page: Page) => page.getByRole("button", { name: "그만두기" });
const ask = (page: Page) => page.getByTestId("leave-confirm");
const kept = (page: Page) => page.getByTestId("unsaved");
async function demo(page: Page) {
  await page.goto("/app");
  await page.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  await expect(main(page)).toContainText("30,500원");
}
/** 에이전트가 질문 없이 끝까지 정리한 증빙 묶음 단계까지 간다 (행사 다과 26,400원). */
async function toBundle(page: Page) {
  await page.getByRole("button", { name: "+ 지출 추가" }).click();
  await page.getByRole("button", { name: "가상 영수증 사용" }).click();
  await expect(page.getByAltText("올린 영수증 미리보기")).toBeVisible();
  await page.getByRole("button", { name: "다음: 가릴 부분 확인" }).click();
  await page.getByRole("button", { name: "가림 상자 추가" }).click();
  await page.getByRole("button", { name: "에이전트에게 맡기기" }).click();
  await expect(page.getByTestId("bundle")).toContainText("행사 다과 · 26,400원");
}

test("그만두기: 모든 단계에 있고, 적은 것이 없으면 바로 나가고 있으면 묻는다", async ({ page }) => {
  let n = 0;
  await page.route("**/api/agent/expense", (route) => route.fulfill({ ...ndjson, body: n++ === 0 ? askTurn : doneTurn }));
  await demo(page);

  // 올리기: 적은 것이 없으면 묻지 않고 목록으로
  await page.getByRole("button", { name: "+ 지출 추가" }).click();
  await expect(page.getByRole("button", { name: "취소" })).toHaveCount(0);
  await quit(page).click();
  await expect(page.getByRole("button", { name: "+ 지출 추가" })).toBeVisible();
  await expect(kept(page)).toHaveCount(0);

  // 대체 증빙: 그만두기와 이전이 있다. 사유를 적으면 묻는다
  await page.getByRole("button", { name: "+ 지출 추가" }).click();
  await page.getByRole("button", { name: "영수증이 없어요" }).click();
  await expect(quit(page)).toBeVisible();
  await page.locator("#alt-reason").fill("현장 현금 결제");
  await page.getByRole("button", { name: "이전", exact: true }).click();
  await expect(page.getByRole("button", { name: "다음: 가릴 부분 확인" })).toBeVisible();
  await page.getByRole("button", { name: "영수증이 없어요" }).click();
  await expect(page.locator("#alt-reason")).toHaveValue("현장 현금 결제"); // 적은 사유는 남는다
  await quit(page).click();
  await expect(ask(page)).toContainText("적던 내용을 어떻게 할까요?");
  await ask(page).getByRole("button", { name: "버리고 나가기" }).click();
  await expect(page.getByRole("button", { name: "+ 지출 추가" })).toBeVisible();
  await expect(kept(page)).toHaveCount(0);

  // 올리기(사진 고름) → 계속 쓰기는 있던 단계 그대로
  await page.getByRole("button", { name: "+ 지출 추가" }).click();
  await page.getByRole("button", { name: "가상 영수증 사용" }).click();
  await expect(page.getByAltText("올린 영수증 미리보기")).toBeVisible();
  await quit(page).click();
  await expect(ask(page)).toContainText("영수증 사진 1장. 아직 저장하지 않았습니다.");
  await ask(page).getByRole("button", { name: "계속 쓰기" }).click();
  await expect(page.getByAltText("올린 영수증 미리보기")).toBeVisible();
  // 가림
  await page.getByRole("button", { name: "다음: 가릴 부분 확인" }).click();
  await page.getByRole("button", { name: "가림 상자 추가" }).click();
  await quit(page).click();
  await ask(page).getByRole("button", { name: "계속 쓰기" }).click();
  await expect(page.getByText("가린 상자 1개")).toBeVisible();
  // 질문
  await page.getByRole("button", { name: "에이전트에게 맡기기" }).click();
  await expect(page.getByTestId("question").first()).toBeVisible();
  await expect(quit(page)).toBeVisible();
  // 증빙 묶음
  await page.getByRole("button", { name: "답하고 계속" }).click();
  await expect(page.getByTestId("bundle")).toBeVisible();
  await quit(page).click();
  await expect(ask(page)).toContainText("행사 다과 · 26,400원 · 영수증 사진 1장");
  await ask(page).getByRole("button", { name: "계속 쓰기" }).click();
  await expect(page.getByTestId("bundle")).toContainText("행사 다과 · 26,400원");
  // 직접 입력
  await page.getByRole("button", { name: "수정", exact: true }).click();
  await expect(page.locator("#f-amount")).toHaveValue("26400");
  await quit(page).click();
  await ask(page).getByRole("button", { name: "버리고 나가기" }).click();
  // 기록은 생기지 않았다
  await expect(kept(page)).toHaveCount(0);
  await expect(main(page)).toContainText("2건");
  await expect(main(page)).toContainText("30,500원");
});

test("적던 지출: 나중에 이어 쓰기로 남기고, 목록에서 이어 써 확정한다", async ({ page }) => {
  await page.route("**/api/agent/expense", (route) => route.fulfill({ ...ndjson, body: doneTurn }));
  await demo(page);
  await toBundle(page);
  await quit(page).click();
  await ask(page).getByRole("button", { name: "나중에 이어 쓰기" }).click();
  await expect(kept(page)).toContainText("작성하던 지출이 있습니다.");
  await expect(kept(page)).toContainText("행사 다과 · 26,400원");
  await expect(main(page)).toContainText("2건"); // 기록이 아니다
  await expect(main(page)).toContainText("30,500원");

  // 남아 있는 동안 새 지출을 시작해도 덮지 않는다
  await page.getByRole("button", { name: "+ 지출 추가" }).click();
  await expect(page.getByText("이어서 쓰거나 버린 뒤에 새 지출을 추가해 주세요.")).toBeVisible();
  await expect(kept(page)).toBeVisible();

  // 이어 쓰면 값이 채워진 직접 입력 단계가 열린다. 에이전트 진행 화면이 아니다
  await kept(page).getByRole("button", { name: "이어서 쓰기" }).click();
  await expect(page.getByRole("heading", { name: "직접 입력", level: 1 })).toBeVisible();
  await expect(page.locator("#f-amount")).toHaveValue("26400");
  await expect(page.locator("#f-item")).toHaveValue("행사 다과");
  await expect(page.getByText("영수증 사진이 붙어 있습니다 (가림 처리).")).toBeVisible();
  await page.getByRole("button", { name: "내용 확정" }).click();
  await expect(page.getByTestId("saved-line")).toContainText("영수증 첨부");
  await page.getByRole("button", { name: "검토 목록 보기" }).click();
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await expect(kept(page)).toHaveCount(0);
  await expect(main(page)).toContainText("3건");
  await expect(main(page)).toContainText("56,900원");
  // 확정한 기록에 가린 영수증 사진이 붙어 있다
  await page.getByText("행사 다과").first().click();
  await expect(page.getByTestId("receipt")).toHaveCount(1);
});

test("적던 지출: 뒤로 가기, 새로 고침, 하단 링크로 떠나도 남고, 버리면 사라진다", async ({ page }) => {
  await page.route("**/api/agent/expense", (route) => route.fulfill({ ...ndjson, body: doneTurn }));
  await demo(page);

  // 뒤로 가기: 묻지 않고 남긴 채 목록으로 (앱을 벗어나지 않는다)
  await toBundle(page);
  await page.goBack();
  await expect(page.getByRole("button", { name: "+ 지출 추가" })).toBeVisible();
  await expect(kept(page)).toContainText("행사 다과 · 26,400원");
  // 버리기: 띠가 사라지고 빈 올리기 단계가 열린다
  await kept(page).getByRole("button", { name: "버리기" }).click();
  await expect(kept(page)).toHaveCount(0);
  await expect(main(page)).toContainText("30,500원");
  await page.getByRole("button", { name: "+ 지출 추가" }).click();
  await expect(page.getByAltText("올린 영수증 미리보기")).toHaveCount(0);

  // 새로 고침: 직접 입력에 금액을 적고 새로 고치면 목록에 남아 있다
  await page.getByRole("button", { name: "영수증이 없어요" }).click();
  await page.getByRole("button", { name: "직접 입력", exact: true }).click();
  await page.locator("#f-amount").fill("26400");
  await page.locator("#f-item").fill("현수막 끈");
  await page.reload();
  await expect(kept(page)).toContainText("현수막 끈 · 26,400원");
  await kept(page).getByRole("button", { name: "이어서 쓰기" }).click();
  await expect(page.locator("#f-amount")).toHaveValue("26400");
  await page.getByRole("button", { name: "그만두기" }).click();
  await ask(page).getByRole("button", { name: "버리고 나가기" }).click();
  await expect(kept(page)).toHaveCount(0);

  // 하단 링크: 증빙 묶음에서 처리방침으로 나갔다가 돌아온다
  await toBundle(page);
  await page.getByTestId("legal-links").getByRole("link", { name: "개인정보 처리방침" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await page.goto("/app");
  await expect(kept(page)).toContainText("행사 다과 · 26,400원");
  await kept(page).getByRole("button", { name: "이어서 쓰기" }).click();
  await expect(page.locator("#f-amount")).toHaveValue("26400");
  await page.getByRole("button", { name: "내용 확정" }).click();
  await expect(page.getByTestId("saved-line")).toContainText("26,400원");
  await page.getByRole("button", { name: "검토 목록 보기" }).click();
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await expect(kept(page)).toHaveCount(0);
  await expect(main(page)).toContainText("56,900원");
});

test("수정 취소와 증빙 보완: 온 곳으로 돌아가고, 취소하면 기록이 그대로다", async ({ page }) => {
  await demo(page);
  // 상세 → 수정 → 금액을 바꾼 뒤 취소: 상세로 돌아오고 그대로다
  await page.getByText("인쇄물").first().click();
  await expect(page.getByTestId("detail")).toContainText("18,000원");
  const before = await page.getByTestId("detail").innerText();
  await page.getByRole("button", { name: "수정", exact: true }).click();
  await expect(page.getByTestId("edit-existing")).toContainText("저장된 기록을 고칩니다.");
  await expect(quit(page)).toHaveCount(0);
  await page.locator("#f-amount").fill("30000");
  await page.getByRole("button", { name: "취소" }).click();
  await expect(page.getByRole("heading", { name: "지출 상세", level: 1 })).toBeVisible();
  expect(await page.getByTestId("detail").innerText()).toBe(before);
  await expect(page.getByTestId("history")).toHaveCount(0);
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await expect(kept(page)).toHaveCount(0); // 저장된 기록의 수정은 남기지 않는다
  await expect(main(page)).toContainText("30,500원");

  // 증빙 보완: 상세에서 들어가 취소하면 상세, 검토에서 들어가 저장하면 검토
  await page.getByText("교통비").first().click();
  await page.getByRole("button", { name: "증빙 보완" }).click();
  await page.getByRole("button", { name: "취소" }).click();
  await expect(page.getByRole("heading", { name: "지출 상세", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "증빙 보완" }).click();
  await page.locator("#alt-reason").fill("현장 현금 결제로 영수증 미발급");
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByRole("heading", { name: "지출 상세", level: 1 })).toBeVisible();
  await expect(page.getByText("증빙을 보완했습니다.")).toBeVisible();
});

test("삭제 되돌리기: 목록의 알림 띠에서 되돌리면 건수와 합계가 지우기 전과 같다", async ({ page }) => {
  await demo(page);
  await page.getByText("인쇄물").first().click();
  await page.getByRole("button", { name: "삭제", exact: true }).click();
  await page.getByRole("button", { name: "삭제 확인" }).click();
  const strip = page.getByTestId("undo");
  await expect(strip).toContainText("인쇄물 건을 삭제했습니다.");
  await expect(main(page)).toContainText("1건");
  await expect(main(page)).toContainText("12,500원");
  await strip.getByRole("button", { name: "되돌리기" }).click();
  await expect(strip).toHaveCount(0);
  await expect(main(page)).toContainText("2건");
  await expect(main(page)).toContainText("30,500원");
  await expect(main(page)).toContainText("완료"); // 승인까지 끝난 기록 그대로 돌아온다
  // 새로 고쳐도 남아 있다
  await page.reload();
  await expect(main(page)).toContainText("30,500원");

  // 화면을 옮기면 띠가 사라져 되돌릴 수 없다
  await page.getByText("인쇄물").first().click();
  await page.getByRole("button", { name: "삭제", exact: true }).click();
  await page.getByRole("button", { name: "삭제 확인" }).click();
  await expect(page.getByTestId("undo")).toBeVisible();
  await page.getByRole("button", { name: "검토 목록" }).click();
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await expect(page.getByTestId("undo")).toHaveCount(0);
  await expect(main(page)).toContainText("12,500원");
});

test("떼기: 한 번 더 묻고, 뗀 직후에 되돌릴 수 있다", async ({ page, browser }) => {
  await demo(page);
  await page.getByText("인쇄물").first().click();
  await expect(page.getByTestId("detail")).toContainText("승인");
  await page.getByRole("button", { name: "자료 붙이기" }).click();
  // 자료 붙이기를 그만두면 그 지출의 상세로 돌아온다
  await page.getByRole("button", { name: "그만두기" }).click();
  await expect(page.getByRole("heading", { name: "지출 상세", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "자료 붙이기" }).click();
  await page.locator("#att-file").setInputFiles({ name: "statement.png", mimeType: "image/png", buffer: await draw(browser, sheets[1][1]) });
  await page.getByRole("button", { name: "이 지출에 붙이기" }).click();
  const box = page.getByTestId("attachments");
  await expect(box).toContainText("거래명세서");
  await expect(page.getByTestId("receipt")).toHaveCount(1);

  // 떼기 → 취소: 그대로다
  await box.getByRole("button", { name: "떼기", exact: true }).click();
  await expect(page.getByTestId("confirm-detach")).toContainText("거래명세서 자료를 뗄까요?");
  await expect(page.getByTestId("confirm-detach")).toContainText("승인된 기록이면 떼면 승인이 풀립니다.");
  await page.getByTestId("confirm-detach").getByRole("button", { name: "취소" }).click();
  await expect(page.getByTestId("confirm-detach")).toHaveCount(0);
  await expect(page.getByTestId("receipt")).toHaveCount(1);

  // 떼기 확인 → 되돌리기
  await box.getByRole("button", { name: "떼기", exact: true }).click();
  await page.getByTestId("confirm-detach").getByRole("button", { name: "떼기 확인" }).click();
  const strip = page.getByTestId("undo-detach");
  await expect(strip).toContainText("거래명세서 자료를 뗐습니다.");
  await expect(page.getByTestId("receipt")).toHaveCount(0);
  await strip.getByRole("button", { name: "되돌리기" }).click();
  await expect(strip).toHaveCount(0);
  await expect(page.getByText("거래명세서 자료를 다시 붙였습니다.")).toBeVisible();
  await expect(page.getByTestId("receipt")).toHaveCount(1);
  await expect(box.getByRole("button", { name: "떼기", exact: true })).toHaveCount(1);
});
