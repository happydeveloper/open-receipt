// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 소개 페이지의 자주 묻는 질문: 처음에는 질문만 보이고, 질문을 누르면 답이 펼쳐진다.
 */
import { expect, test } from "@playwright/test";
import { landingKo } from "../lib/copy/landing.ko";

test("자주 묻는 질문: 질문을 누르면 답이 펼쳐지고, 다시 누르면 접힌다", async ({ page }) => {
  await page.goto("/");
  const faq = page.getByTestId("faq");
  await expect(faq.getByRole("heading", { level: 2 })).toHaveText(landingKo.faq.title);
  await expect(faq.locator("details")).toHaveCount(landingKo.faq.items.length);
  const [q, a] = landingKo.faq.items[0];
  await expect(faq.getByText(a)).toBeHidden();
  await faq.getByText(q).click();
  await expect(faq.getByText(a)).toBeVisible();
  await faq.getByText(q).click();
  await expect(faq.getByText(a)).toBeHidden();
  // 영어 페이지에도 같은 수의 질문이 있다
  await page.goto("/en");
  await expect(page.getByTestId("faq").locator("details")).toHaveCount(landingKo.faq.items.length);
  await page.getByTestId("faq").locator("summary").first().click();
  await expect(page.getByTestId("faq").locator("details p").first()).toBeVisible();
});

test("QR 코드: 넓은 화면의 소개 페이지에 앱으로 가는 QR 코드가 보이고, 휴대폰 폭에서는 숨는다", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const qr = page.getByTestId("qr");
  await expect(qr).toBeVisible();
  await expect(qr.getByRole("img")).toHaveAttribute("alt", landingKo.hero.qr.alt);
  expect((await page.request.head("/qr-app.svg")).status()).toBe(200);
  expect(await qr.getByRole("img").evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(qr).toBeHidden();
});
