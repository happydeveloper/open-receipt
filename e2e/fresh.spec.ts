// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 시나리오: 메신저 안의 브라우저(카카오톡 등)가 예전 화면을 붙들고 있을 때.
 *
 *  1. 서버와 같은 화면이면 아무 일도 없다 (다시 열지 않는다).
 *  2. 서버에 새 화면이 나왔으면 저절로 새 주소(?v=)로 다시 연다. 초대 링크(# 뒤)는 그대로 둔다.
 *  3. 다시 열었는데도 예전 화면이면 또 열지 않고 알린다. 단추로 직접 다시 열 수 있다.
 *  4. 기록은 그대로 남는다.
 *
 * 빌드한 서버나 배포본에서만 뜻이 있다 (개발 서버의 코드 파일에는 지문이 없어 견주지 않는다).
 * 그래서 개발 서버에서는 건너뛴다. `npm run build && npx next start` 뒤 BASE_URL을 주거나, 배포본을 대상으로 돌린다.
 */
import { expect, test, type Page } from "@playwright/test";

const hashed = (p: Page) => p.evaluate(() => [...document.scripts].some((s) => /\/_next\/static\/chunks\/app\/.*-[0-9a-f]{12,}\.js/.test(s.src)));
/** 서버가 "새 화면"을 내주는 것처럼 꾸민다: 화면이 최신인지 묻는 요청에, 코드 파일 이름이 바뀐 화면을 돌려준다. */
async function pretendNewDeploy(p: Page) {
  await p.route(/\/app\?fresh=/, async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/(static\/chunks\/app\/[^"'\\]*?-)[0-9a-f]{12,}(\.js)/g, "$10000000000000000$2");
    await route.fulfill({ response: res, body });
  });
}

test("예전 화면: 서버와 같으면 그대로, 새 화면이 나왔으면 저절로 다시 열고, 그래도 예전이면 알린다", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/app");
  test.skip(!(await hashed(page)), "개발 서버에서는 코드 파일에 지문이 없어 견주지 않는다");

  // 1. 서버와 같은 화면: 다시 열지 않는다
  const visited: string[] = [];
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) visited.push(f.url()); });
  await page.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  await expect(page.getByText("교통비").first()).toBeVisible();
  await page.waitForTimeout(3000);
  expect(visited.filter((u) => u.includes("?v="))).toEqual([]);
  await expect(page.getByTestId("stale-screen")).toHaveCount(0);

  // 2. 서버에 새 화면이 나왔다: 다시 돌아오면(또는 새로 열면) 저절로 새 주소로 다시 연다
  await pretendNewDeploy(page);
  await page.goto("/app#keep-this");
  await page.reload();
  await expect.poll(() => visited.some((u) => /\/app\?v=\d+#keep-this$/.test(u)), { timeout: 30_000 }).toBe(true);

  // 3. 다시 열었는데도 예전 화면이다 (이 테스트에서는 계속 그렇게 꾸민다): 또 열지 않고 알린다
  await expect(page.getByTestId("stale-screen")).toContainText("예전 화면이 떠 있습니다", { timeout: 30_000 });
  const before = visited.filter((u) => u.includes("?v=")).length;
  await page.waitForTimeout(4000);
  expect(visited.filter((u) => u.includes("?v=")).length).toBe(before); // 끝없이 다시 열지 않는다
  expect(page.url()).toMatch(/\/app#keep-this$/); // 주소의 표식은 지워지고 # 뒤는 그대로다
  // 4. 기록은 그대로다
  await expect(page.getByText("교통비").first()).toBeVisible();

  // 단추로 직접 다시 연다. 이번에는 서버가 지금 화면과 같다고 답한다: 안내가 사라진다
  await page.unroute(/\/app\?fresh=/);
  await page.getByRole("button", { name: "새 화면으로 다시 열기" }).click();
  await expect.poll(() => visited.filter((u) => u.includes("?v=")).length, { timeout: 30_000 }).toBeGreaterThan(before);
  await expect(page.getByText("교통비").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(2000);
  await expect(page.getByTestId("stale-screen")).toHaveCount(0);
});
