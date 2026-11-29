// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 다국어: 소개 페이지와 사용 안내가 영어 주소(/en, /en/guide)에서 영어로 나오고, 언어 고르기로 오갈 수 있다.
 */
import { expect, test } from "@playwright/test";

test("다국어: 소개 페이지를 영어로 보고, 언어 고르기로 한국어와 오간다", async ({ page }) => {
  await page.goto("/");
  // 한국어 페이지는 주소에 언어가 붙지 않고, 다른 언어 주소를 검색 엔진에 알린다
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  for (const [lang, path] of [["ko", "/"], ["en", "/en"], ["x-default", "/"]]) {
    expect(new URL((await page.locator(`link[rel="alternate"][hreflang="${lang}"]`).getAttribute("href"))!).pathname, lang).toBe(path);
  }
  await page.locator("header").getByTestId("lang-switch").getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL(/\/en$/);
  await expect(page.getByRole("heading", { level: 1, name: "When the event is over, just upload the receipts" })).toBeVisible();
  await expect(page).toHaveTitle(/Open Receipt/);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator(".lp")).toHaveAttribute("lang", "en");
  expect(new URL((await page.locator('link[rel="canonical"]').getAttribute("href"))!).pathname).toBe("/en");
  // 앱은 아직 한국어뿐이라는 안내가 있다
  await expect(page.getByTestId("app-notice")).toContainText("Korean");
  // 본문에 옮기지 않은 한국어가 없다 (언어 고르기의 "한국어"만 빼고)
  const body = await page.locator("main").innerText();
  expect(body.match(/[가-힣]+/g) ?? []).toEqual([]);
  // 한국어와 같은 구성: 단계 일곱, 화면 사진 열 장, 대체 글도 영어
  await expect(page.locator(".lp-step")).toHaveCount(7);
  const shots = page.locator(".lp-phone img");
  await expect(shots).toHaveCount(10);
  for (const alt of await shots.evaluateAll((els) => els.map((el) => (el as HTMLImageElement).alt))) expect(alt).toMatch(/^[\x20-\x7e]{10,}$/);
  // 휴대폰 폭에서 가로로 넘치지 않고, 머리말이 한 줄이다
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect((await page.locator("header.lp-nav").boundingBox())!.height).toBeLessThan(72);

  // 출시 알림 양식도 영어로 안내한다
  await page.getByRole("button", { name: "Sign up for launch updates" }).click();
  await expect(page.locator('.astryx-banner[data-status="error"]')).toContainText("Please check the email address");

  // 사용 안내도 영어 주소로 이어진다
  await page.getByRole("link", { name: "Approver guide" }).click();
  await expect(page).toHaveURL(/\/en\/guide#approver$/);
  await expect(page.getByRole("heading", { name: "Look at the screen and follow along" })).toBeVisible();
  await expect(page.getByTestId("guide-step")).toHaveCount(26);
  await expect(page.getByRole("heading", { name: "What the approver does" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // 한국어로 돌아가면 같은 페이지(사용 안내)의 한국어 주소로 간다
  await page.locator("header").getByTestId("lang-switch").getByRole("link", { name: "한국어" }).click();
  await expect(page).toHaveURL(/\/guide$/);
  await expect(page.getByRole("heading", { name: "화면을 보고 그대로 따라 하세요" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
});

test("다국어: /ko로 들어오면 언어가 붙지 않은 주소로 보낸다", async ({ page }) => {
  await page.goto("/ko");
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
  await page.goto("/ko/guide");
  await expect(page).toHaveURL(/\/guide$/);
});
