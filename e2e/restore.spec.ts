// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 기록을 통째로 바꾸는 동작은 묻고, 복구 지점을 남기고, 되돌릴 수 있다 (TO-BE R1·R2·R3, 상태 분석서 K1~K6·I11).
 *
 *  1. 새로 시작: 확인 전에는 기록 수가 그대로다. 확인하면 기록만 비고, 목록의 "되돌리기"로 건수와 합계가 돌아온다.
 *  2. 데모로 바꾸기: 확인하면 데모 2건이 되고, 설정의 "직전 상태로 되돌리기"로 원래 단체와 기록이 돌아온다.
 *  3. 백업 가져오기: 파일을 골라도 바로 바뀌지 않고 견줘 보여 준다. 확인한 뒤에도 되돌릴 수 있다.
 *  4. 쓰던 기기의 "소개 다시 보기"에는 시작 양식과 데모 단추가 없다.
 */
import { expect, test, type Page } from "@playwright/test";

const stats = (page: Page) => page.locator("main");
/** 단체 정보를 적고 시작한 뒤, 영수증 없이 직접 입력으로 지출 한 건을 저장하고 목록으로 돌아온다. */
async function startOwn(page: Page) {
  await page.goto("/app");
  await page.locator("#s-org").fill("새벽 독서모임");
  await page.locator("#s-submitter").fill("한총무");
  await page.locator("#s-project").fill("가을 낭독회");
  await page.getByRole("button", { name: "시작하기" }).click();
  await expect(page.getByText("이 사업에는 아직 기록이 없습니다.")).toBeVisible();
  await page.getByRole("button", { name: "+ 지출 추가" }).click();
  await page.getByRole("button", { name: "영수증이 없어요" }).click();
  await page.locator("#alt-reason").fill("현장 현금 결제");
  await page.getByRole("button", { name: "직접 입력", exact: true }).click();
  await page.locator("#f-date").fill("2026-11-21");
  await page.locator("#f-amount").fill("41000");
  await page.locator("#f-item").fill("대관료");
  await page.locator("#f-pay").click();
  await page.getByRole("option", { name: "현금" }).click();
  await page.locator("#f-project").fill("가을 낭독회");
  await page.getByRole("button", { name: "내용 확정" }).click();
  await expect(page.getByTestId("saved-line")).toContainText("41,000원");
  await page.getByRole("button", { name: "검토 목록 보기" }).click();
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await expect(stats(page)).toContainText("41,000원");
}
const openDanger = async (page: Page, label: string) => {
  await page.getByRole("button", { name: "설정" }).click();
  await page.getByRole("button", { name: "위험한 작업 펼치기" }).click();
  await page.getByRole("button", { name: label }).click();
};

test("새로 시작: 확인 전에는 그대로이고, 비운 뒤 목록의 되돌리기로 건수와 합계가 돌아온다", async ({ page }) => {
  await page.goto("/app");
  await page.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  await expect(stats(page)).toContainText("30,500원");

  // 눌렀다가 취소: 아무것도 바뀌지 않는다
  await openDanger(page, "이 공간 비우고 새로 시작");
  const card = page.getByTestId("danger");
  await expect(card).toContainText("이 공간을 비우고 새로 시작할까요?");
  await expect(card).toContainText("지금 기록 2건이 지워집니다");
  await expect(card).toContainText("복구 지점으로 남아 되돌릴 수 있습니다");
  await card.getByRole("button", { name: "취소" }).click();
  await expect(page.getByTestId("restore-point")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "모든 기록 지우고 데모로 초기화" })).toHaveCount(0);
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await expect(stats(page)).toContainText("2건");
  await expect(stats(page)).toContainText("30,500원");

  // 확인: 기록만 비고 단체 이름과 사업은 남는다. 시작 양식을 다시 거치지 않는다
  await openDanger(page, "이 공간 비우고 새로 시작");
  await card.getByRole("button", { name: "바꾸기 확인" }).click();
  await expect(page.getByText("이 사업에는 아직 기록이 없습니다.")).toBeVisible();
  await expect(page.getByTestId("restored")).toContainText("기록을 비웠습니다.");
  await expect(page.getByTestId("restored")).toContainText("바꾸기 전 기록 2건");
  await expect(stats(page)).toContainText("0건");
  await expect(page.locator("header")).toContainText("다온 나눔모임 (가상)");
  await expect(page.locator("#project")).toContainText("자원봉사자 워크숍");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("open-receipt:v1") ?? "[]").length)).toBe(0);

  // 되돌리기: 건수, 합계, 상태 이름표가 그대로다. 복구 지점은 사라진다
  await page.getByTestId("restored").getByRole("button", { name: "되돌리기" }).click();
  await expect(page.getByText("새로 시작 전의 상태로 되돌렸습니다.")).toBeVisible();
  await expect(stats(page)).toContainText("2건");
  await expect(stats(page)).toContainText("30,500원");
  await expect(stats(page)).toContainText("인쇄물");
  await expect(stats(page)).toContainText("증빙 보완");
  await page.getByRole("button", { name: "설정" }).click();
  await expect(page.getByTestId("restore-point")).toHaveCount(0);
  // 새로 고쳐도 되돌린 기록이 남아 있다
  await page.goto("/app");
  await expect(stats(page)).toContainText("30,500원");
});

test("데모로 바꾸기: 확인하면 데모가 되고, 설정의 직전 상태로 되돌리기로 원래 단체와 기록이 돌아온다", async ({ page }) => {
  await startOwn(page);
  await openDanger(page, "데모 데이터로 바꾸기");
  const card = page.getByTestId("danger");
  await expect(card).toContainText("데모 데이터로 바꿀까요?");
  await expect(card).toContainText("지금 기록 1건과 설정이 바뀝니다.");
  await expect(card).not.toContainText("단체 공간 연결도 끊깁니다"); // 연결되어 있지 않다
  await card.getByRole("button", { name: "바꾸기 확인" }).click();
  await expect(page.getByTestId("restored")).toContainText("데모 데이터로 바꿨습니다.");
  await expect(page.getByTestId("restored")).toContainText("바꾸기 전 기록 1건");
  await expect(page.locator("header")).toContainText("다온 나눔모임 (가상)");
  await expect(stats(page)).toContainText("2건");
  await expect(stats(page)).toContainText("30,500원");

  // 띠를 그냥 두고 설정으로 간다. 띠는 사라져도 백업 카드에 복구 지점이 남아 있다
  await page.getByRole("button", { name: "설정" }).click();
  const point = page.getByTestId("restore-point");
  await expect(point).toContainText("데모로 바꾸기 전 · 기록 1건");
  await point.getByRole("button", { name: "직전 상태로 되돌리기" }).click();
  await expect(page.getByText("데모로 바꾸기 전의 상태로 되돌렸습니다.")).toBeVisible();
  await expect(page.locator("header")).toContainText("새벽 독서모임");
  await expect(stats(page)).toContainText("1건");
  await expect(stats(page)).toContainText("41,000원");
  await expect(stats(page)).toContainText("대관료");
  await page.getByRole("button", { name: "설정" }).click();
  await expect(page.getByTestId("restore-point")).toHaveCount(0);
});

test("백업 가져오기: 파일을 골라도 확인 전에는 그대로이고, 가져온 뒤에도 되돌릴 수 있다", async ({ page, browser }) => {
  // 다른 기기에서 데모 2건짜리 백업 파일을 만든다
  const other = await (await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ko-KR" })).newPage();
  await other.goto("/app");
  await other.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  await other.getByRole("button", { name: "설정" }).click();
  const [dl] = await Promise.all([other.waitForEvent("download"), other.getByRole("button", { name: "백업 내보내기" }).click()]);
  const path = (await dl.path())!;

  await startOwn(page);
  await page.getByRole("button", { name: "설정" }).click();
  await page.locator("#import").setInputFiles(path);
  const ask = page.getByTestId("import-confirm");
  await expect(ask).toContainText("백업을 가져올까요?");
  await expect(ask).toContainText("파일의 기록 2건 · 원본 사진 0장 · 내보낸 날 " + new Date().toISOString().slice(0, 4));
  await expect(ask).toContainText("지금 기록 1건이 파일의 기록으로 바뀝니다. 합치지 않습니다.");
  // 취소하면 그대로다
  await ask.getByRole("button", { name: "취소" }).click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByTestId("restore-point")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("open-receipt:v1") ?? "[]").length)).toBe(1);

  // 같은 파일을 다시 골라 확인한다
  await page.locator("#import").setInputFiles(path);
  await ask.getByRole("button", { name: "가져오기 확인" }).click();
  await expect(page.getByTestId("restored")).toContainText("백업에서 기록 2건을 가져왔습니다.");
  await expect(page.locator("header")).toContainText("다온 나눔모임 (가상)");
  await expect(stats(page)).toContainText("30,500원");
  await page.getByTestId("restored").getByRole("button", { name: "되돌리기" }).click();
  await expect(page.getByText("백업 가져오기 전의 상태로 되돌렸습니다.")).toBeVisible();
  await expect(page.locator("header")).toContainText("새벽 독서모임");
  await expect(stats(page)).toContainText("1건");
  await expect(stats(page)).toContainText("41,000원");

  // 백업 파일이 아니면 확인 화면 없이 알리고, 복구 지점도 생기지 않는다
  await page.getByRole("button", { name: "설정" }).click();
  await page.locator("#import").setInputFiles({ name: "other.json", mimeType: "application/json", buffer: Buffer.from("{\"hello\":1}") });
  await expect(page.locator("main")).toContainText("열린영수증 백업 파일이 아닙니다.");
  await expect(ask).toHaveCount(0);
  await expect(page.getByTestId("restore-point")).toHaveCount(0);
});

test("소개 다시 보기: 쓰던 기기에서는 읽기만 하는 화면이고 기록이 그대로다", async ({ page }) => {
  await page.goto("/app");
  await page.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  await page.getByRole("button", { name: "설정" }).click();
  await page.getByRole("button", { name: "소개 다시 보기" }).click();
  await expect(page.getByText("지출 한 건마다 증빙 묶음을 완성합니다")).toBeVisible();
  await expect(page.getByText("이 기기에서 이미 쓰고 있는 공간입니다.")).toBeVisible();
  await expect(page.getByRole("button", { name: "시작하기" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "데모 데이터 불러오기" })).toHaveCount(0);
  await expect(page.locator("#s-org")).toHaveCount(0);
  // 뒤로 가기는 설정으로 돌아간다
  await page.goBack();
  await expect(page.getByRole("heading", { name: "설정", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "소개 다시 보기" }).click();
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await expect(stats(page)).toContainText("2건");
  await expect(stats(page)).toContainText("30,500원");
});

test("단체 공간에 연결된 채 새로 시작: 연결이 끊긴다고 알리고, 되돌리면 같은 초대 링크가 돌아온다", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/app");
  await page.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  await page.getByRole("button", { name: "설정" }).click();
  await page.getByRole("button", { name: "단체 공간 만들기" }).click();
  await expect(page.locator("#invite-link")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("workspace")).toContainText("동기화했습니다.", { timeout: 60_000 });
  const invite = await page.locator("#invite-link").inputValue();

  await page.getByRole("button", { name: "위험한 작업 펼치기" }).click();
  await page.getByRole("button", { name: "이 공간 비우고 새로 시작" }).click();
  const card = page.getByTestId("danger");
  await expect(card).toContainText("지금 기록 2건이 지워집니다");
  await expect(card).toContainText("단체 공간 연결도 끊깁니다(다른 기기와 서버의 기록은 그대로입니다).");
  await card.getByRole("button", { name: "바꾸기 확인" }).click();
  await expect(page.getByTestId("restored")).toContainText("기록을 비웠습니다.");
  await expect(page.getByTestId("sync-status")).toHaveCount(0);

  // 이 기기의 연결만 끊겼다
  await page.getByRole("button", { name: "설정" }).click();
  await expect(page.locator("#invite-link")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "단체 공간 만들기" })).toBeVisible();
  await expect(page.getByTestId("restore-point")).toContainText("새로 시작 전 · 기록 2건");

  // 되돌리면 기록과 함께 같은 단체 공간 연결이 돌아온다
  await page.getByTestId("restore-point").getByRole("button", { name: "직전 상태로 되돌리기" }).click();
  await expect(page.locator("main")).toContainText("30,500원");
  await expect(page.getByTestId("sync-status")).toBeVisible();
  await page.getByRole("button", { name: "설정" }).click();
  await expect(page.locator("#invite-link")).toHaveValue(invite);
  await expect(page.getByTestId("restore-point")).toHaveCount(0);
});
