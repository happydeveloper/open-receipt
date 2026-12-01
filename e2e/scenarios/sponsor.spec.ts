// 후원자 시나리오: 로그인도 설치도 없이, 단체가 보낸 링크 하나로 본다. 번호는 docs/scenario-tests.md 의 시나리오 번호와 같다.
import { expect, test, type Page } from "@playwright/test";
import { addManual, addReceipt, createSpace, join, knownIssue, MOBILE, openSponsorView, ORG, savedToList, sponsorOpens, startOrg, syncDevice } from "./helpers";

const SNACK = { date: "2026-12-20", amount: 42000, merchant: "한빛마트", item: "캠프 간식", paymentMethod: "personal", project: ORG.project, budgetCategory: "회의·행사비", purpose: "참가자 간식 구매", payer: "김다온", reimbursement: "needed" };
const SNACK_SUMMARY = "겨울 캠프 참가자 간식 구매. 김다온 개인 카드 선결제, 환급 요청.";

/**
 * 단체(총무 김다온)가 두 사업의 지출을 올리고 후원자용 보기를 연다.
 * 겨울 캠프: 영수증 있는 캠프 간식 42,000원(개인 선결제·환급 필요), 영수증 없는 버스 대절 300,000원. 봄 소풍: 도시락 80,000원.
 * 끝나면 총무 기기는 겨울 캠프의 목록 화면에 있고 서버와 맞춰져 있다.
 */
async function publish(page: Page): Promise<{ invite: string; link: string }> {
  await startOrg(page);
  await addManual(page, { date: "2027-04-10", amount: "80000", item: "도시락", project: "봄 소풍" });
  await savedToList(page);
  await addReceipt(page, SNACK, SNACK_SUMMARY);
  await savedToList(page);
  await addManual(page, { date: "2026-12-21", amount: "300000", item: "버스 대절", merchant: "새길관광", purpose: "참가자 이동", pay: "계좌이체", reason: "기사 이정훈 계좌로 직접 이체" });
  await savedToList(page);
  const invite = await createSpace(page);
  const link = await openSponsorView(page);
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await syncDevice(page);
  return { invite, link };
}

test("S-11 후원자가 링크를 연다: 사업별 결산보고서와 가린 영수증을 보고, 이름·가맹점·목적·사유와 고치는 기능은 보이지 않는다", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { invite, link } = await publish(page);
  expect(link).not.toContain(invite.split(".").pop()!); // 후원자 링크에 구성원 열쇠가 들어 있지 않다

  const sponsor = await (await browser.newContext(MOBILE)).newPage();
  const calls: string[] = [];
  sponsor.on("request", (r) => { if (r.url().includes("/api/")) calls.push(`${r.method()} ${new URL(r.url()).pathname}${new URL(r.url()).search}`); });
  await sponsor.goto(link);
  const main = sponsor.locator("main");
  await expect(main).toContainText("다온 나눔모임에서 후원자께 공유한 결산보고서입니다.", { timeout: 30_000 });
  await expect(main).toContainText("읽기 전용 · 이름 가림");

  // 겨울 캠프: 합계, 건별 내역과 증빙 종류, 가린 영수증 한 장
  await expect(sponsor.getByRole("heading", { name: "겨울 캠프 결산보고서" })).toBeVisible();
  await expect(sponsor.locator("#report-total")).toHaveText("342,000원");
  await expect(main).not.toContainText("도시락");
  await expect(sponsor.getByRole("row").filter({ hasText: "버스 대절" }).filter({ hasText: "대체 증빙(이체확인증)" })).toHaveCount(1);
  await expect(sponsor.getByRole("row").filter({ hasText: "캠프 간식" }).filter({ hasText: "영수증 첨부" })).toHaveCount(1);
  const receipt = sponsor.getByTestId("receipt");
  await expect(receipt).toHaveCount(1);
  await expect(receipt).toContainText("2026-12-20 · 캠프 간식 · 42,000원");
  await expect(receipt.getByAltText(/가린 영수증/)).toBeVisible({ timeout: 20_000 });
  await expect(sponsor.getByRole("radio", { name: "원본" })).toHaveCount(0);

  // 보이지 않아야 하는 것: 사람 이름, 가맹점, 목적, 영수증 없는 사유, 요약 문장
  for (const secret of ["김다온", "박대표", "이정훈", "한빛마트", "새길관광", "참가자 간식 구매", "참가자 이동", "직접 이체"]) await expect(main, secret).not.toContainText(secret);
  await expect(sponsor.getByRole("row").filter({ hasText: "가림" }).filter({ hasText: "승인 전" })).toHaveCount(1); // 환급 대상의 결제자
  // 고치는 기능이 없다. 인쇄와 새로 고침만 있다.
  await expect(sponsor.getByRole("button", { name: /승인|수정|삭제|지출 추가|내려받기|공유/ })).toHaveCount(0);
  await expect(sponsor.getByRole("button", { name: "인쇄" })).toBeVisible();
  // 휴대폰 폭에서 화면이 가로로 넘치지 않는다
  expect(await sponsor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // 후원자 화면은 후원자용 자료와 후원자용 사진만 서버에서 받는다. 아무것도 올리지 않는다.
  expect(calls.length).toBeGreaterThan(1);
  for (const c of calls) expect(c).toMatch(/^GET \/api\/sync\/[A-Za-z0-9_-]+\/(view|img\/[A-Za-z0-9_-]+\?kind=view)$/);
  // 후원자 브라우저에는 단체의 기록이 저장되지 않는다
  expect(await sponsor.evaluate(() => Object.keys(localStorage).filter((k) => !k.startsWith("open-receipt:seen:")))).toEqual([]);

  // 사업이 둘이면 고를 수 있고, 사업마다 합계와 내역이 따로 나온다
  await sponsor.locator("#v-project").click();
  await expect(sponsor.getByRole("option", { name: "겨울 캠프 (342,000원)" })).toBeVisible();
  await sponsor.getByRole("option", { name: "봄 소풍 (80,000원)" }).click();
  await expect(sponsor.getByRole("heading", { name: "봄 소풍 결산보고서" })).toBeVisible();
  await expect(sponsor.locator("#report-total")).toHaveText("80,000원");
  await expect(sponsor.getByRole("row").filter({ hasText: "도시락" }).filter({ hasText: "2027-04-10" })).toHaveCount(1);
  await expect(sponsor.getByRole("row").filter({ hasText: "버스 대절" })).toHaveCount(0);
  await expect(sponsor.getByText("첨부된 영수증 사진이 없습니다.")).toBeVisible();
});

test("S-17 [발견된 문제] 후원자가 다른 사업으로 바꾸면 앞서 보던 사업의 영수증은 화면에서 사라져야 한다", async ({ page, browser }) => {
  knownIssue("후원자 화면에서 영수증 묶음과 지문 카드가 같은 key(사업 이름)를 써서, 사업을 바꿀 때 앞 사업의 영수증 묶음이 지워지지 않고 남는다 (app/v/page.tsx).");
  test.setTimeout(180_000);
  const { link } = await publish(page);
  const sponsor = await sponsorOpens(browser, link);
  await expect(sponsor.getByTestId("receipt")).toHaveCount(1, { timeout: 30_000 });
  await sponsor.locator("#v-project").click();
  await sponsor.getByRole("option", { name: "봄 소풍 (80,000원)" }).click();
  await expect(sponsor.getByRole("heading", { name: "봄 소풍 결산보고서" })).toBeVisible();
  await expect(sponsor.getByText("첨부된 영수증 사진이 없습니다.")).toBeVisible();
  await expect(sponsor.getByTestId("receipt")).toHaveCount(0); // 봄 소풍에는 영수증 사진이 없다
});

test("S-12 단체가 이름 표시를 켜거나 기록을 지우면, 후원자가 새로 고쳤을 때 그대로 반영되고 지문이 달라졌다고 알려 준다", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { link } = await publish(page);
  const sponsor = await sponsorOpens(browser, link);
  const main = sponsor.locator("main");
  await expect(sponsor.locator("#report-total")).toHaveText("342,000원", { timeout: 30_000 });
  const print1 = (await sponsor.locator("#report-print").textContent())!;
  expect(print1).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
  await expect(sponsor.getByTestId("proof")).toContainText("기기 1대");
  await expect(sponsor.getByTestId("proof-changed")).toHaveCount(0);
  // 단체가 보는 보고서의 지문과 같다
  await page.getByRole("button", { name: "결산보고서" }).click();
  await expect(page.locator("#report-print")).toHaveText(print1);
  await page.getByRole("button", { name: "지출 목록으로" }).click();

  // 이름 표시를 켠다: 기록은 그대로이므로 지문은 같고, 결제자 이름과 요약 문장이 보인다
  await page.getByRole("button", { name: "설정" }).click();
  await page.getByRole("radio", { name: "이름 표시" }).click();
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await syncDevice(page);
  await sponsor.getByRole("button", { name: "새로 고침" }).click();
  await expect(sponsor.getByRole("row").filter({ hasText: "김다온" }).filter({ hasText: "승인 전" })).toHaveCount(1, { timeout: 30_000 });
  await expect(main).toContainText("김다온 개인 카드 선결제, 환급 요청.");
  await expect(main).not.toContainText("이름 가림");
  await expect(sponsor.locator("#report-print")).toHaveText(print1);
  await expect(sponsor.getByTestId("proof-changed")).toHaveCount(0);
  // 이름을 켜면 요약 문장이 그대로 나간다(요약에 적힌 목적도 함께). 가맹점과 영수증 없는 사유는 여전히 나가지 않는다.
  for (const secret of ["한빛마트", "새길관광", "직접 이체", "이정훈"]) await expect(main, secret).not.toContainText(secret);

  // 단체가 버스 대절 건을 지운다: 합계가 줄고, 지난번과 달라졌다고 알려 준다
  await page.getByText("버스 대절").click();
  await page.getByRole("button", { name: "삭제", exact: true }).click();
  await page.getByRole("button", { name: "삭제 확인" }).click();
  await syncDevice(page);
  await sponsor.getByRole("button", { name: "새로 고침" }).click();
  await expect(sponsor.locator("#report-total")).toHaveText("42,000원", { timeout: 30_000 });
  await expect(main).not.toContainText("버스 대절");
  await expect(sponsor.getByTestId("proof-changed")).toContainText("지난번에 보신 뒤 이 보고서의 기록이 바뀌었습니다");
  await expect(sponsor.getByTestId("proof-changed")).toContainText(print1);
  await expect(sponsor.locator("#report-print")).not.toHaveText(print1);
  // 다시 열면(바뀐 것을 이미 본 뒤) 경고가 반복되지 않는다
  await sponsor.reload();
  await expect(sponsor.locator("#report-total")).toHaveText("42,000원", { timeout: 30_000 });
  await expect(sponsor.getByTestId("proof-changed")).toHaveCount(0);
});

test("S-13 잘못된 링크와 닫힌 보기: 링크가 잘렸을 때, 열쇠가 틀렸을 때, 없는 단체일 때, 단체가 보기를 닫았을 때 각각 이유를 알려 준다", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { link } = await publish(page);
  const sponsor = await sponsorOpens(browser, link);
  await expect(sponsor.locator("#report-total")).toHaveText("342,000원", { timeout: 30_000 });
  const [id, key] = link.split("#")[1].split(".");
  const open = async (hash: string) => { await sponsor.goto(new URL(`/v${hash}`, link).href); await sponsor.reload(); };

  // 메신저에서 링크가 잘린 경우
  await open(`#${id}.${key.slice(0, 10)}`);
  await expect(sponsor.getByText("링크가 잘렸거나 형식이 맞지 않습니다. 보낸 분께 링크를 다시 받아 주세요.", { exact: true })).toBeVisible();
  await expect(sponsor.getByRole("heading", { name: "보고서를 열 수 없습니다" })).toBeVisible();
  // 열쇠가 다른 경우 (한 글자만 바뀌어도 열리지 않는다)
  await open(`#${id}.${key.slice(0, -2)}${key.endsWith("AA") ? "BB" : "AA"}`);
  await expect(sponsor.getByText("이 링크로는 보고서를 열 수 없습니다. 보낸 분께 링크를 다시 받아 주세요.", { exact: true })).toBeVisible({ timeout: 20_000 });
  // 없는 단체 공간
  await open(`#${"Z".repeat(22)}.${key}`);
  await expect(sponsor.getByText("아직 공유된 결산보고서가 없습니다.", { exact: true })).toBeVisible({ timeout: 20_000 });
  // 어느 경우에도 보고서 내용은 보이지 않는다
  await expect(sponsor.locator("#report-total")).toHaveCount(0);

  // 올바른 링크로 다시 열면 보인다. 단체가 보기를 닫으면 같은 링크로 더 볼 수 없다.
  await open(`#${id}.${key}`);
  await expect(sponsor.locator("#report-total")).toHaveText("342,000원", { timeout: 30_000 });
  await page.getByRole("button", { name: "설정" }).click();
  await page.getByRole("radio", { name: "닫힘" }).click();
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await syncDevice(page);
  await sponsor.getByRole("button", { name: "새로 고침" }).click();
  await expect(sponsor.getByText("단체에서 후원자용 보기를 닫았습니다.").first()).toBeVisible({ timeout: 30_000 });
  await expect(sponsor.locator("#report-total")).toHaveCount(0);
  await expect(sponsor.getByTestId("receipt")).toHaveCount(0);
});

test("S-14 후원자 링크로는 단체 공간에 구성원으로 들어갈 수 없다", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { link } = await publish(page);
  // 후원자가 받은 링크의 주소와 열쇠를 초대 링크 모양으로 바꿔 본다
  const intruder = await sponsorOpens(browser, new URL(`/app#join=${link.split("#")[1]}`, link).href);
  await expect(intruder.getByRole("heading", { name: "초대받은 단체 공간에 참여합니다" })).toBeVisible();
  await intruder.locator("#j-name").fill("지나가는 사람");
  await intruder.getByRole("radio", { name: "승인하는 사람" }).click();
  await intruder.getByRole("button", { name: "참여하기" }).click();
  await expect(intruder.getByTestId("sync-status")).toContainText("이 초대 링크로는 단체 공간을 열 수 없습니다. 링크를 다시 받아 주세요.", { timeout: 30_000 });
  await expect(intruder.getByText("캠프 간식")).toHaveCount(0);
  await expect(intruder.getByText("버스 대절")).toHaveCount(0);
  // 이 기기에서 지출을 만들어 동기화해도 단체의 기록에는 들어가지 않는다
  await addManual(intruder, { date: "2026-12-25", amount: "999000", item: "끼워 넣은 지출", project: ORG.project });
  await savedToList(intruder);
  await intruder.getByRole("button", { name: "동기화", exact: true }).click();
  await expect(intruder.getByTestId("sync-status")).toContainText("이 초대 링크로는 단체 공간을 열 수 없습니다.", { timeout: 30_000 });
  await syncDevice(page);
  await expect(page.getByText("끼워 넣은 지출")).toHaveCount(0);
  await expect(page.getByText("342,000원")).toBeVisible();
});

test("S-15 [발견된 문제] 합계와 글자 수가 그대로인 수정(항목 이름을 같은 길이로 바꿈)도 후원자가 새로 고치면 보여야 한다", async ({ page, browser }) => {
  knownIssue("후원자용 자료를 다시 올릴지 정하는 표식이 글자 수와 합계만 견준다 (lib/sync-client.ts 의 bundleSig).");
  test.setTimeout(180_000);
  const { link } = await publish(page);
  const sponsor = await sponsorOpens(browser, link);
  await expect(sponsor.locator("main")).toContainText("버스 대절", { timeout: 30_000 });
  await page.getByText("버스 대절").click();
  await page.getByRole("button", { name: "수정", exact: true }).click();
  await page.locator("#f-item").fill("버스 임차");
  await page.getByRole("button", { name: "내용 확정" }).click();
  await savedToList(page);
  await expect(page.getByText("버스 임차")).toBeVisible();
  await syncDevice(page);
  await sponsor.getByRole("button", { name: "새로 고침" }).click();
  await expect(sponsor.locator("#report-total")).toHaveText("342,000원", { timeout: 30_000 });
  await expect(sponsor.locator("main")).toContainText("버스 임차", { timeout: 15_000 });
});

test("S-16 승인자가 다른 기기에서 승인하면 후원자가 보는 승인 완료 금액과 환급 대상의 승인 표시가 바뀐다", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { invite, link } = await publish(page);
  const sponsor = await sponsorOpens(browser, link);
  await expect(sponsor.getByRole("row").filter({ hasText: /2건\s*342,000원\s*0원/ })).toHaveCount(1, { timeout: 30_000 });
  const approver = await join(browser, invite, "박대표", "승인하는 사람");
  await expect(approver.getByText("캠프 간식")).toBeVisible({ timeout: 30_000 });
  await approver.getByRole("button", { name: "검토 목록" }).click();
  await expect(approver.getByRole("button", { name: "승인", exact: true })).toHaveCount(2);
  await approver.getByRole("listitem").filter({ hasText: "캠프 간식 42,000원" }).getByRole("button", { name: "승인", exact: true }).click();
  await approver.getByRole("button", { name: "지출 목록으로" }).click();
  await syncDevice(approver);
  await sponsor.getByRole("button", { name: "새로 고침" }).click();
  await expect(sponsor.getByRole("row").filter({ hasText: /2건\s*342,000원\s*42,000원/ })).toHaveCount(1, { timeout: 30_000 });
  await expect(sponsor.getByRole("row").filter({ hasText: "가림" }).filter({ hasText: "승인 완료" })).toHaveCount(1);
  await expect(sponsor.getByTestId("proof")).toContainText("기기 2대");
  await expect(sponsor.locator("main")).not.toContainText("박대표");
});
