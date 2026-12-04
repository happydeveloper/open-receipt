// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 내용이 채워진 지출 추가 링크(/app#add?…): 다른 도구가 넘긴 내용으로 지출 추가 화면이 열리고, 사람이 확정해야 저장된다.
 */
import { expect, test } from "@playwright/test";

const LINK = "/app#add?date=2026-11-20&amount=" + encodeURIComponent("31,500원") + "&item=" + encodeURIComponent("현수막 제작") + "&merchant=" + encodeURIComponent("한빛인쇄")
  + "&pay=" + encodeURIComponent("계좌이체") + "&purpose=" + encodeURIComponent("행사 안내 현수막") + "&memo=" + encodeURIComponent("피클이 넘긴 주문 내역");

test("지출 추가 링크: 쓰던 앱에서 열면 받은 내용이 채워지고, 확정하기 전에는 저장되지 않는다", async ({ page }) => {
  await page.goto("/app");
  await page.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  const before = await page.locator("main").innerText();
  expect(before).not.toContain("현수막 제작");

  // 앱을 열어 둔 채 링크를 연다 (화면이 새로 뜨지 않고 주소의 # 부분만 바뀐다)
  await page.goto(LINK);
  const box = page.getByTestId("prefill");
  await expect(box).toContainText("링크로 받은 내용 6칸을 채워 두었습니다");
  await expect(box).toContainText("아직 저장하지 않았습니다");
  await expect(box).toContainText("현수막 제작 · 31,500원 · 11/20");
  await expect(box).toContainText("한빛인쇄 · 행사 안내 현수막 · 계좌이체");
  await expect(page.locator("#memo")).toHaveValue("피클이 넘긴 주문 내역");
  // 주소에서 내용이 지워져, 새로 고쳐도 다시 채워지지 않는다
  expect(new URL(page.url()).hash).toBe("");

  // 그만두고 버리면 아무것도 남지 않는다 (받은 내용이 있으므로 어떻게 할지 묻는다)
  await page.getByRole("button", { name: "그만두기" }).click();
  await page.getByRole("button", { name: "버리고 나가기" }).click();
  await expect(page.getByTestId("unsaved")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("현수막 제작");

  // 다시 열어, 받은 내용을 확인하고 고친 뒤 직접 확정한다
  await page.goto(LINK);
  await page.getByRole("button", { name: "받은 내용 확인하고 고치기" }).click();
  await expect(page.locator("#f-amount")).toHaveValue("31500");
  await expect(page.locator("#f-item")).toHaveValue("현수막 제작");
  await expect(page.locator("#f-merchant")).toHaveValue("한빛인쇄");
  // 받은 값은 초안으로 표시되고, 사람이 고치면 표시가 지워진다
  await expect(page.locator("main")).toContainText("초안입니다");
  await page.locator("#f-amount").fill("32000");
  await page.locator("#f-project").fill("자원봉사자 워크숍");
  await page.getByRole("button", { name: "내용 확정" }).click();
  await expect(page.getByTestId("saved-line")).toContainText("현수막 제작");
  await expect(page.getByTestId("saved-line")).toContainText("32,000원");
});

test("지출 추가 링크: 처음 온 사람은 시작한 뒤에 받은 내용이 열린다. 쓸 수 없는 값은 버린다", async ({ page }) => {
  await page.goto("/app#add?amount=-900&date=2026-13-40&item=" + encodeURIComponent("강사 교통비") + "&pay=bitcoin");
  await expect(page.getByRole("button", { name: "데모 데이터 불러오기" })).toBeVisible();
  await expect(page.getByTestId("prefill")).toHaveCount(0);
  await page.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  const box = page.getByTestId("prefill");
  await expect(box).toContainText("링크로 받은 내용 1칸을 채워 두었습니다");
  await expect(box).toContainText("강사 교통비");
  await expect(box).not.toContainText("900");
});

test("지출 추가 링크: 내용 없이 열면 빈 지출 추가 화면이 열린다", async ({ page }) => {
  await page.goto("/app");
  await page.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  await page.goto("/app#add");
  await expect(page.getByTestId("prefill")).toContainText("링크로 지출 추가 화면을 열었습니다");
  await expect(page.getByRole("button", { name: "사진 선택" })).toBeVisible();
});
