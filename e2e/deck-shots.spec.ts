// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 시연 시나리오 발표 자료(docs/demo)에 넣을 화면 사진을 실제 앱에서 캡처한다. SHOTS_DECK=1일 때만 실행.
 *   SHOTS_DECK=1 npx playwright test e2e/deck-shots.spec.ts
 * 시연 순서(등록자 → 승인자 → 등록자 마감 → 후원자)대로 찍는다. 누를 곳에는 빨간 테두리를 그린다.
 * 에이전트 응답은 e2e/mocks.ts의 가짜 응답이고, 단체와 영수증은 모두 가상 자료다.
 */
import { test, type Browser, type Locator, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { act, askTurn, closeTurn, doneTurn, finished, groupTurn, ndjson, returnTurn, sseBody, started } from "./mocks";
import { draw, sheets } from "./papers";

test.skip(!process.env.SHOTS_DECK, "SHOTS_DECK=1일 때만 실행");
const DIR = "docs/demo/shots";
mkdirSync(DIR, { recursive: true });
const phone = { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, locale: "ko-KR" };
test.use({ ...phone, actionTimeout: 15_000 });

const hideDevTools = (page: Page) => page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
async function shot(page: Page, name: string, target?: Locator, row = false) {
  await hideDevTools(page);
  if (target) {
    await target.evaluate((el: HTMLElement) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(250);
    await target.evaluate((el: HTMLElement, wholeRow: boolean) => {
      const box = ((wholeRow && el.closest("li, [role='listitem']")) || el).getBoundingClientRect();
      const pad = 5, edge = 3;
      const left = Math.max(edge, box.left - pad), top = Math.max(edge, box.top - pad);
      const right = Math.min(window.innerWidth - edge, box.right + pad), bottom = Math.min(window.innerHeight - edge, box.bottom + pad);
      const ring = document.createElement("div");
      ring.id = "deck-ring";
      ring.style.cssText = `position:fixed;z-index:99999;pointer-events:none;box-sizing:border-box;border:4px solid #e5484d;border-radius:12px;left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px`;
      document.body.appendChild(ring);
    }, row);
  } else await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${DIR}/${name}.png` });
  await page.evaluate(() => document.getElementById("deck-ring")?.remove());
}
/** 없어도 시연 흐름이 끊기지 않는 장면. 실패하면 적어 두고 넘어간다. */
async function extra(name: string, fn: () => Promise<void>) {
  try { await fn(); } catch (e) { console.log(`건너뜀: ${name} — ${String(e).split("\n")[0]}`); }
}
async function syncDevice(p: Page) {
  const status = p.getByTestId("sync-status");
  const before = Number(await status.getAttribute("data-sync-count"));
  await p.getByRole("button", { name: "동기화", exact: true }).click();
  await test.expect.poll(async () => Number(await status.getAttribute("data-sync-count")), { timeout: 60_000 }).toBeGreaterThan(before);
}
async function drawBox(page: Page, from: number, to: number) {
  const box = (await page.locator(".maskwrap").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.05, box.y + box.height * from);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.95, box.y + box.height * to, { steps: 4 });
  await page.mouse.up();
}
async function statementPng(browser: Browser): Promise<Buffer> {
  const p = await (await browser.newContext({ viewport: { width: 420, height: 470 }, deviceScaleFactor: 2 })).newPage();
  await p.setContent(`<body style="font-family:'Apple SD Gothic Neo',sans-serif;padding:24px;margin:0"><h2 style="margin:0 0 8px">거래명세서</h2><p>가상몰 (시연용 가상 자료)</p>
    <p>주문일 2026-11-18 · 주문번호 V-0000-0001</p><p>받는 분 김가상 · 서울시 가상구 예시로 1</p>
    <table border="1" cellpadding="8" style="border-collapse:collapse;width:100%"><tr><th>품목</th><th>수량</th><th>금액</th></tr>
    <tr><td>과자 모둠 세트</td><td>2</td><td>12,000</td></tr><tr><td>음료 1.5L</td><td>4</td><td>8,400</td></tr><tr><td>종이컵·접시</td><td>1</td><td>6,000</td></tr>
    <tr><td colspan="2"><b>합계</b></td><td><b>26,400원</b></td></tr></table><p style="color:#666;font-size:13px">실제 거래가 아닙니다.</p></body>`);
  const png = await p.screenshot();
  await p.context().close();
  return png;
}

test("시연 자료용 화면 캡처: 한 건 기록부터 후원자 공개까지", async ({ page, browser }) => {
  test.setTimeout(300_000);
  let n = 0;
  await page.route("**/api/agent/expense", (route) => route.fulfill({ ...ndjson, body: n++ === 0 ? askTurn : doneTurn }));
  await page.route("**/api/agent/close", (route) => route.fulfill({ ...ndjson, body: closeTurn }));
  const receipt = readFileSync("public/demo-receipt.png");

  /* ---------- 등록자 (총무) ---------- */
  await page.goto("/app");
  await page.locator("#s-org").fill("다온 나눔모임");
  await page.locator("#s-submitter").fill("김다온");
  await page.locator("#s-approver").fill("박대표");
  await page.locator("#s-project").fill("자원봉사자 워크숍");
  await shot(page, "01-start", page.getByRole("button", { name: "데모 데이터 불러오기" }));
  await page.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  await shot(page, "02-list", page.getByRole("button", { name: "+ 지출 추가" }));
  await page.getByRole("button", { name: "+ 지출 추가" }).click();
  await page.locator("#file").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: receipt });
  await page.getByAltText("올린 영수증 미리보기").waitFor();
  await shot(page, "03-upload", page.getByRole("button", { name: "다음: 가릴 부분 확인" }));
  await page.getByRole("button", { name: "다음: 가릴 부분 확인" }).click();
  await drawBox(page, 0.8, 0.9);
  await shot(page, "04-mask", page.getByRole("button", { name: "에이전트에게 맡기기" }));
  await page.getByRole("button", { name: "에이전트에게 맡기기" }).click();
  await page.locator("#q-purpose").waitFor();
  await extra("05a-steps", async () => { await page.evaluate(() => window.scrollTo(0, 0)); await shot(page, "05a-steps"); });
  await page.locator("#q-purpose").fill("워크숍 다과 구매");
  await page.locator("#q-payer").fill("김○○");
  await page.getByRole("radio", { name: "환급 필요" }).click();
  await shot(page, "05-ask", page.getByRole("button", { name: "답하고 계속" }));
  await page.getByRole("button", { name: "답하고 계속" }).click();
  await page.locator("#f-summary").waitFor();
  await extra("06a-result", () => shot(page, "06a-result", page.locator("#f-summary")));
  await extra("06b-sources", () => shot(page, "06b-sources", page.getByText("환급 이체 확인증").first()));
  await shot(page, "06-confirm", page.getByRole("button", { name: "내용 확정" }));
  await page.getByRole("button", { name: "내용 확정" }).click();
  await shot(page, "07-saved", page.getByRole("button", { name: "거래명세서 등 자료 붙이기" }));
  await page.getByRole("button", { name: "거래명세서 등 자료 붙이기" }).click();
  await page.locator("#att-file").setInputFiles({ name: "statement.png", mimeType: "image/png", buffer: await statementPng(browser) });
  await page.locator(".maskwrap").waitFor();
  await page.locator(".maskwrap").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await drawBox(page, 0.285, 0.36);
  await page.getByRole("button", { name: "이 지출에 붙이기" }).click();
  await page.getByTestId("attachments").waitFor();
  await shot(page, "08-bundle", page.getByTestId("attachments"));

  // 단체 공간: 초대 링크와 후원자용 링크
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await page.getByRole("button", { name: "설정" }).click();
  await page.getByRole("button", { name: "단체 공간 만들기" }).click();
  await page.locator("#invite-link").waitFor({ timeout: 30_000 });
  const invite = await page.locator("#invite-link").inputValue();
  await shot(page, "09-invite", page.locator("#invite-link"));
  await page.getByRole("radio", { name: "열림" }).click();
  await page.locator("#viewer-link").waitFor();
  const viewerLink = await page.locator("#viewer-link").inputValue();
  await shot(page, "10-viewer-link", page.locator("#viewer-link"));
  await extra("11-backup", () => shot(page, "11-backup", page.getByRole("button", { name: "백업 내보내기" })));
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await syncDevice(page);

  /* ---------- 승인자 (대표) ---------- */
  const approver = await (await browser.newContext(phone)).newPage();
  await approver.goto(invite);
  await approver.locator("#j-name").fill("박대표");
  await approver.getByRole("radio", { name: "승인하는 사람" }).click();
  await shot(approver, "12-join", approver.getByRole("button", { name: "참여하기" }));
  await approver.getByRole("button", { name: "참여하기" }).click();
  await approver.getByText("행사 다과").waitFor({ timeout: 30_000 });
  await syncDevice(approver);
  await approver.getByText("행사 다과").first().click();
  await approver.getByTestId("receipt").first().locator("img").waitFor();
  await shot(approver, "13-detail", approver.getByTestId("receipt").first().getByRole("radiogroup"));
  await approver.getByRole("button", { name: "지출 목록으로" }).click();
  await approver.getByRole("button", { name: "검토 목록" }).click();
  await shot(approver, "14-approve", approver.getByRole("button", { name: "승인", exact: true }).first());
  await approver.getByRole("button", { name: "승인", exact: true }).first().click();
  await approver.getByText(/승인했습니다/).first().waitFor();
  await shot(approver, "15-approved");
  await approver.getByRole("button", { name: "지출 목록으로" }).click();
  await syncDevice(approver);

  /* ---------- 등록자: 마감 점검과 결산보고서 ---------- */
  await syncDevice(page);
  await page.getByRole("button", { name: "검토 목록" }).click();
  await page.getByRole("button", { name: "마감 점검 맡기기" }).click();
  await page.getByTestId("briefing").waitFor();
  await shot(page, "18-close", page.getByTestId("briefing"));
  await page.getByRole("button", { name: "결산보고서 보기" }).click();
  await shot(page, "19-report");
  await extra("20-report-list", async () => {
    await page.getByRole("heading", { name: "4. 지출 내역" }).evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(400); await hideDevTools(page);
    await page.screenshot({ path: `${DIR}/20-report-list.png` });
  });
  await extra("21-print", () => shot(page, "21-print", page.getByRole("heading", { name: "9. 변조 확인용 지문" })));
  await shot(page, "22-download", page.getByRole("button", { name: "보고서 내려받기" }));
  await extra("23-share", () => shot(page, "23-share", page.getByRole("button", { name: "공유 링크 만들기" })));
  await extra("24-closing", () => shot(page, "24-closing", page.getByRole("button", { name: "이 사업 마감하기" })));

  /* ---------- 후원자 ---------- */
  const sponsor = await (await browser.newContext(phone)).newPage();
  await sponsor.goto(viewerLink);
  await sponsor.locator("#report-total").waitFor({ timeout: 30_000 });
  await shot(sponsor, "25-sponsor");
  await sponsor.getByTestId("receipt").first().locator("img").waitFor({ timeout: 20_000 });
  await sponsor.getByRole("heading", { name: "8. 영수증" }).evaluate((el) => el.scrollIntoView({ block: "start" }));
  await sponsor.waitForTimeout(600);
  await hideDevTools(sponsor);
  await sponsor.screenshot({ path: `${DIR}/26-sponsor-receipts.png` });
});

test("시연 자료용 화면 캡처: 여러 장 올리고 같은 거래 묶기", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const read = [
    { record: { date: "2026-11-18", amount: 26400, merchant: "가상페이먼츠", item: "행사 다과", paymentMethod: "org_card" }, docType: "카드영수증" },
    { record: { date: "2026-11-19", amount: 26400, merchant: "(주)가상몰", item: "행사 다과", paymentMethod: "org_card" }, docType: "거래명세서" },
    { record: { date: "2026-11-18", amount: 26400, merchant: "가상몰", item: "행사 다과", paymentMethod: "org_card" }, docType: "주문내역" },
    { record: { date: "2026-11-18", amount: 18000, merchant: "가상인쇄소", item: "현수막", paymentMethod: "org_card" }, docType: "간이영수증" },
  ];
  let seen = 0;
  await page.route("**/api/agent/expense", async (route) => {
    const body = route.request().postDataJSON();
    const p = read[seen++ % read.length];
    await route.fulfill({ ...ndjson, body: sseBody(started, act("update_record", "기록을 채웠습니다"), { type: "STATE_SNAPSHOT", snapshot: { ...body.state, record: { ...body.state.record, ...p.record }, docType: p.docType, aiFields: Object.keys(p.record), summary: `${p.record.item} 구입.`, checklist: [], sources: [] } }, finished()) });
  });
  await page.route("**/api/agent/group", async (route) => {
    const docs = route.request().postDataJSON().state.documents;
    const same = docs.filter((d: any) => d.amount === 26400);
    const main = same.find((d: any) => d.docType === "카드영수증") ?? same[0];
    await route.fulfill({ ...ndjson, body: groupTurn(docs, same.length >= 2 ? [{ ids: same.map((d: any) => d.id), mainId: main.id, reason: "세 서류의 금액이 26,400원으로 같고 모두 가상몰 거래입니다. 주문일과 발행일이 하루 차이입니다.", mismatch: "" }] : []) });
  });
  const files = [];
  for (const [name, html] of sheets) files.push({ name, mimeType: "image/png", buffer: await draw(browser, html) });

  await page.goto("/app");
  await page.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  await page.getByRole("button", { name: "영수증 여러 장 올리기" }).click();
  await page.locator("#bulk-files").setInputFiles(files);
  await page.getByTestId("bulk-list").getByText("인쇄영수증.png").waitFor();
  await shot(page, "30-bulk", page.getByRole("button", { name: "4장 에이전트에게 맡기기" }));
  await page.getByRole("button", { name: "4장 에이전트에게 맡기기" }).click();
  await page.getByTestId("group").waitFor({ timeout: 60_000 });
  await shot(page, "31-group", page.getByTestId("group").getByRole("button", { name: "한 건으로 합치기" }));
  await page.getByTestId("group").getByRole("button", { name: "한 건으로 합치기" }).click();
  await page.getByText(/한 건으로 합쳤습니다/).first().waitFor();
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await extra("32-drafts", () => shot(page, "32-drafts", page.getByRole("button", { name: /초안 \d+건 한꺼번에 확정/ })));
  await page.getByText("행사 다과").first().click();
  await page.getByTestId("attachments").waitFor();
  await shot(page, "33-merged", page.getByTestId("attachments"));
  // 되돌리기: 다른 건(현수막)을 확정한 뒤 사유와 함께 되돌리고, 근거를 찾게 한다
  await extra("16-return", async () => {
    await page.route("**/api/agent/return", (route) => route.fulfill({ ...ndjson, body: returnTurn }));
    await page.getByRole("button", { name: "지출 목록으로" }).click();
    const all = page.getByRole("button", { name: /초안 \d+건 한꺼번에 확정/ });
    if (await all.count()) await all.click();
    await page.getByText("현수막").first().click();
    const decide = page.getByTestId("decide");
    await decide.getByRole("button", { name: "되돌리기" }).click();
    await page.locator("#return-reason").fill("간이영수증 대신 카드전표를 붙여 주세요");
    await shot(page, "16-return", decide.getByRole("button", { name: "되돌리기" }));
    await decide.getByRole("button", { name: "되돌리기" }).click();
    await page.getByText(/되돌렸습니다/).first().waitFor();
    await page.waitForTimeout(1500);
    if (!(await page.getByText(/적격증빙/).count())) await page.getByRole("button", { name: /근거 (다시 )?찾기/ }).first().click();
    await shot(page, "17-grounds", page.getByText(/적격증빙/).first());
  });
});

test("시연 자료용 화면 캡처: 소개·평가·개발자 안내 (넓은 화면)", async ({ browser }) => {
  test.setTimeout(120_000);
  const wide = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, locale: "ko-KR" })).newPage();
  const at = async (url: string, name: string, sel?: string) => {
    await extra(name, async () => {
      await wide.goto(url);
      await wide.waitForLoadState("networkidle");
      await hideDevTools(wide);
      if (sel) await wide.locator(sel).first().evaluate((el) => el.scrollIntoView({ block: "start" }));
      await wide.waitForTimeout(500);
      await wide.screenshot({ path: `${DIR}/${name}.png` });
    });
  };
  await at("/", "40-landing");
  await at("/", "41-eval", "#eval");
  await at("/", "42-liner", "#liner");
  await at("/", "43-tech", "#tech");
  await at("/developers", "44-developers");
  await at("/guide", "45-guide");
  await at("/en", "46-en");
  await at("/privacy", "47-privacy");
});

/** 시연에서 '영수증 여러 장 올리기'에 쓸 가상 서류 네 장을 파일로 남긴다. */
test("시연용 가상 서류 네 장 저장", async ({ browser }) => {
  const { writeFileSync } = await import("node:fs");
  mkdirSync("docs/demo/papers", { recursive: true });
  for (const [name, html] of sheets) writeFileSync(`docs/demo/papers/${name}`, await draw(browser, html));
});
