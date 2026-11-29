// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 개인정보 처리방침과 이용약관: 두 문서가 열리고, 어느 화면에서든 하단의 링크로 찾아갈 수 있다.
 */
import { expect, test } from "@playwright/test";

test("처리방침과 약관: 문서가 열리고 서로 이어진다", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1, name: "개인정보 처리방침" })).toBeVisible();
  await expect(page.locator("main section")).toHaveCount(13);
  await expect(page.locator("main")).toContainText("회원가입 없이 쓰는 서비스");
  await page.getByRole("link", { name: "이용약관 보기" }).click();
  await expect(page).toHaveURL(/\/terms$/);
  await expect(page.getByRole("heading", { level: 1, name: "이용약관" })).toBeVisible();
  await expect(page.locator("main section")).toHaveCount(14);
  // 약관에서 처리방침의 해당 조항으로 간다
  await page.getByRole("link", { name: "개인정보 처리방침 5번" }).click();
  await expect(page).toHaveURL(/\/privacy#space$/);
});

test("처리방침과 약관: 모든 화면 하단에 링크가 있다", async ({ page }) => {
  for (const path of ["/", "/guide"]) {
    await page.goto(path);
    const footer = page.locator("footer");
    await expect(footer.getByRole("link", { name: "개인정보 처리방침" })).toHaveAttribute("href", "/privacy");
    await expect(footer.getByRole("link", { name: "이용약관" })).toHaveAttribute("href", "/terms");
  }
  for (const path of ["/app", "/developers", "/r", "/v", "/privacy", "/terms"]) {
    await page.goto(path);
    const links = page.getByTestId("legal-links");
    await expect(links.getByRole("link", { name: "개인정보 처리방침" })).toHaveAttribute("href", "/privacy");
    await expect(links.getByRole("link", { name: "이용약관" })).toHaveAttribute("href", "/terms");
  }
  // 앱 안의 다른 화면에도 따라온다
  await page.goto("/app");
  await page.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  await expect(page.getByTestId("legal-links")).toBeVisible();
  await page.getByTestId("legal-links").getByRole("link", { name: "이용약관" }).click();
  await expect(page).toHaveURL(/\/terms$/);
});
