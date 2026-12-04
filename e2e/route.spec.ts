// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 주소와 뒤로 가기 (TO-BE R5·D2, 상태 분석서 A14·L10, 화면 이동 T04·T36).
 *
 *  1. 화면을 옮기면 주소에 ?view=가 실리고, 뒤로 가기는 앱을 벗어나지 않고 앞 화면으로 간다. 새로 고치면 같은 화면이다.
 *  2. 주소로 바로 열기: ?view=settings는 설정, 없는 기록의 상세와 ?view=add는 목록, 시작 전 기기는 소개.
 */
import { expect, test } from "@playwright/test";

const title = (name: string) => ({ name, level: 1 as const });

test("뒤로 가기: 목록 → 상세 → 뒤로, 목록 → 검토 → 상세 → 뒤로 두 번", async ({ page }) => {
  await page.goto("/app");
  await page.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  await expect(page).toHaveURL(/\/app\?view=list$/);

  await page.getByText("인쇄물").first().click();
  await expect(page.getByRole("heading", title("지출 상세"))).toBeVisible();
  await expect(page).toHaveURL(/\/app\?view=detail&id=seed-print$/);
  // 상세를 연 채 새로 고치면 같은 상세가 다시 열린다
  await page.reload();
  await expect(page.getByRole("heading", title("지출 상세"))).toBeVisible();
  await expect(page.getByTestId("detail")).toContainText("18,000원");
  await page.goBack();
  await expect(page.getByRole("heading", title("열린영수증"))).toBeVisible();
  await expect(page.getByRole("button", { name: "+ 지출 추가" })).toBeVisible();
  await expect(page).toHaveURL(/\/app\?view=list$/);

  // 더 깊이 들어가도 한 칸씩 돌아온다
  await page.getByRole("button", { name: "검토 목록" }).click();
  await expect(page).toHaveURL(/view=review$/);
  await page.getByText("교통비").first().click();
  await expect(page).toHaveURL(/view=detail&id=seed-transport$/);
  await page.goBack();
  await expect(page.getByRole("heading", title("검토"))).toBeVisible();
  await expect(page).toHaveURL(/view=review$/);
  await page.goBack();
  await expect(page.getByRole("button", { name: "+ 지출 추가" })).toBeVisible();
  // 앞으로 가기도 된다
  await page.goForward();
  await expect(page.getByRole("heading", title("검토"))).toBeVisible();
});

test("주소로 바로 열기: 설정, 없는 기록의 상세, 지출 추가, 예전 화면 표식, 시작 전 기기", async ({ page, browser }) => {
  await page.goto("/app");
  await page.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  await expect(page.getByRole("button", { name: "+ 지출 추가" })).toBeVisible();

  await page.goto("/app?view=settings");
  await expect(page.getByRole("heading", title("설정"))).toBeVisible();
  await expect(page.locator("#s-org")).toHaveValue("다온 나눔모임 (가상)");

  // 이 기기에 없는 기록의 상세: 목록을 열고 알린다
  await page.goto("/app?view=detail&id=no-such-record");
  await expect(page.getByText("그 기록이 이 기기에 없어 지출 목록을 열었습니다.")).toBeVisible();
  await expect(page.getByRole("button", { name: "+ 지출 추가" })).toBeVisible();
  await expect(page).toHaveURL(/\/app\?view=list$/);

  // 지출 추가는 단계가 주소에 없어 목록을 연다
  await page.goto("/app?view=add");
  await expect(page.getByRole("button", { name: "+ 지출 추가" })).toBeVisible();
  await expect(page).toHaveURL(/\/app\?view=list$/);

  // 예전 화면 감지가 붙이는 ?v=는 지워지고 화면 이름은 남는다
  await page.goto("/app?view=review&v=1764000000000");
  await expect(page.getByRole("heading", title("검토"))).toBeVisible();
  await expect(page).toHaveURL(/\/app\?view=review$/);

  // 주소에 화면 이름이 없으면 지금처럼 목록이다
  await page.goto("/app");
  await expect(page.getByRole("button", { name: "+ 지출 추가" })).toBeVisible();
  await expect(page).toHaveURL(/\/app$/);

  // 시작 전 기기는 화면 이름이 있어도 소개가 먼저 뜬다
  const fresh = await (await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ko-KR" })).newPage();
  await fresh.goto("/app?view=settings");
  await expect(fresh.getByRole("button", { name: "시작하기" })).toBeVisible();
  await expect(fresh.getByRole("heading", title("설정"))).toHaveCount(0);
});
