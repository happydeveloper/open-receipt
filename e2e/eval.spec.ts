// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 소개 페이지의 에이전트 평가: 점수, 채점 기준표, 평가 이력이 lib/eval-report.json의 값으로 나온다.
 */
import { expect, test } from "@playwright/test";
import report from "../lib/eval-report.json";

test("에이전트 평가: 소개 페이지에 최근 점수와 기준표, 이력이 보인다", async ({ page }) => {
  const now = report.history[report.history.length - 1];
  await page.goto("/");
  const section = page.getByTestId("eval");
  await expect(section.getByRole("heading", { level: 2 })).toContainText("점수로 보여 드립니다");
  await expect(section).toContainText("매주 한 번");
  await expect(section).toContainText("의도 인식과 도구 사용");
  await expect(section.getByRole("heading", { name: "이렇게 개발합니다" })).toBeVisible();
  await expect(section.getByTestId("eval-dev").locator("li")).toHaveCount(4);
  for (const v of [now.total, now.intent, now.tools]) await expect(section.getByTestId("eval-scores")).toContainText(String(v));
  await expect(section.getByTestId("eval-rubric").locator("tbody tr")).toHaveCount(8);
  await expect(section.getByTestId("eval-history").locator("tbody tr")).toHaveCount(report.history.length);
  await expect(section).toContainText(now.date);
  // 영어 페이지에도 같은 점수가 나온다
  await page.goto("/en");
  await expect(page.getByTestId("eval").getByRole("heading", { level: 2 })).toContainText("score");
  await expect(page.getByTestId("eval-scores")).toContainText(String(now.total));
});
