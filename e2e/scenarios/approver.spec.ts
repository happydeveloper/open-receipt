// 영수증을 처리하는 사람(대표·승인자) 시나리오. 번호는 docs/scenario-tests.md 의 시나리오 번호와 같다.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { closeTurn, ndjson, returnTurn, sseBody, started } from "../mocks";
import { addManual, createSpace, join, savedToList, startOrg, syncDevice } from "./helpers";

/** 총무(김다온)가 승인 대기 1건과 증빙 보완 1건을 올리고 단체 공간을 만든다. 승인자(박대표)가 다른 기기에서 참여한다. */
async function team(page: Page, browser: Browser): Promise<Page> {
  await startOrg(page);
  await addManual(page, { date: "2026-12-20", amount: "42000", item: "캠프 간식", pay: "개인 선결제", payer: "김다온", reimb: "환급 필요", reason: "간이영수증 분실" });
  await savedToList(page);
  await addManual(page, { date: "2026-12-21", amount: "300000", item: "버스 대절", pay: "계좌이체", reason: null });
  await savedToList(page);
  const invite = await createSpace(page);
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  const approver = await join(browser, invite, "박대표", "승인하는 사람");
  await expect(approver.getByText("버스 대절")).toBeVisible({ timeout: 30_000 });
  return approver;
}

test("A-11 승인자가 초대 링크로 들어와 검토한다: 승인 대기 건만 승인할 수 있고, 증빙이 빠진 건과 자기가 올린 건은 승인할 수 없다", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const approver = await team(page, browser);

  await approver.getByRole("button", { name: "검토 목록" }).click();
  await expect(approver.getByText("승인자 박대표")).toBeVisible();
  await expect(approver.getByText("보완이 필요한 2건")).toBeVisible();
  // 무엇을 확인해야 하는지 건마다 보인다
  await expect(approver.getByText("환급 여부와 승인자 확인")).toBeVisible();
  await expect(approver.getByText("이체확인증 또는 대체 증빙 첨부")).toBeVisible();
  // 승인 버튼은 승인 대기 건 하나에만 있다. 증빙이 빠진 건에는 "보완"만 있다.
  await expect(approver.getByRole("button", { name: "승인", exact: true })).toHaveCount(1);
  await expect(approver.getByRole("button", { name: "보완", exact: true })).toHaveCount(1);

  await approver.getByRole("button", { name: "승인", exact: true }).click();
  await expect(approver.getByText("캠프 간식 42,000원을 승인했습니다.")).toBeVisible();
  await expect(approver.getByText("보완이 필요한 1건")).toBeVisible();
  await expect(approver.getByRole("button", { name: "승인", exact: true })).toHaveCount(0);

  // 결산보고서: 승인 완료 금액과 환급 대상의 승인 표시가 바뀐다
  await approver.getByRole("button", { name: "결산보고서 보기" }).click();
  await expect(approver.locator("#report-total")).toHaveText("342,000원");
  await expect(approver.getByRole("row").filter({ hasText: /2건\s*342,000원\s*42,000원\s*1건/ })).toHaveCount(1); // 지출 건수 · 합계 · 승인 완료 금액 · 확인할 항목
  await expect(approver.getByRole("row").filter({ hasText: "김다온" }).filter({ hasText: "승인 완료" })).toHaveCount(1);
  await expect(approver.getByText("확인할 항목이 1건 남아 있습니다.")).toBeVisible();

  // 승인자가 직접 올린 지출은 스스로 승인할 수 없다
  await approver.getByRole("button", { name: "지출 목록으로" }).click();
  await addManual(approver, { date: "2026-12-22", amount: "20000", item: "대표 주차비" });
  await approver.getByRole("button", { name: "검토 목록 보기" }).click();
  await expect(approver.getByTestId("no-approve")).toHaveText("내가 올린 지출은 다른 승인자가 승인합니다");
  await expect(approver.getByRole("button", { name: "승인", exact: true })).toHaveCount(0);

  // 총무 기기에는 승인자의 이름으로 승인이 기록되고, 서명도 다른 기기의 것으로 확인된다
  await approver.getByRole("button", { name: "지출 목록으로" }).click();
  await syncDevice(approver);
  await syncDevice(page);
  await page.getByText("캠프 간식").click();
  await expect(page.getByTestId("detail")).toContainText("제출 김다온 · 승인 박대표");
  await expect(page.getByTestId("detail")).toContainText(/승인 서명박대표 기기 · 열쇠 [0-9a-f]{8}/);
  await expect(page.getByTestId("history")).toContainText("승인했습니다");
  await expect(page.getByTestId("history")).toContainText("박대표");
  await expect(page.getByTestId("approval-audit")).toHaveCount(0);
});

test("A-12 (확인 필요) 승인자가 올라온 기록의 오타를 고치면 제출자가 승인자로 바뀌어, 그 승인자는 이 건을 승인할 수 없게 된다", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const approver = await team(page, browser);
  await approver.getByText("캠프 간식").click();
  await expect(approver.getByTestId("detail")).toContainText("제출 김다온 · 승인 전");
  await approver.getByRole("button", { name: "수정", exact: true }).click();
  await approver.locator("#f-item").fill("캠프 간식(참가자용)");
  await approver.getByRole("button", { name: "내용 확정" }).click();
  await approver.getByRole("button", { name: "검토 목록 보기" }).click();
  // 승인자가 한 명뿐이면 이 건은 올린 사람이 다시 열어 확정해 줘야 승인할 수 있다
  await expect(approver.getByTestId("no-approve")).toHaveText("내가 올린 지출은 다른 승인자가 승인합니다");
  await expect(approver.getByRole("button", { name: "승인", exact: true })).toHaveCount(0);
  await approver.getByText("캠프 간식(참가자용)").first().click();
  await expect(approver.getByTestId("detail")).toContainText("제출 박대표 · 승인 전");
});

test("A-13 승인한 뒤 올린 사람이 금액을 고치면 승인자 기기에서 승인이 풀리고 이유가 이력에 남는다. 다시 승인하면 양쪽에서 완료된다", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const approver = await team(page, browser);
  await approver.getByRole("button", { name: "검토 목록" }).click();
  await approver.getByRole("button", { name: "승인", exact: true }).click();
  await approver.getByRole("button", { name: "지출 목록으로" }).click();
  await syncDevice(approver);

  // 총무: 승인된 기록의 금액을 고친다
  await syncDevice(page);
  await page.getByText("캠프 간식").click();
  await expect(page.getByText("완료된 기록을 수정하거나 자료를 붙이고 떼면 다시 승인받아야 합니다.")).toBeVisible();
  await page.getByRole("button", { name: "수정", exact: true }).click();
  await page.locator("#f-amount").fill("45000");
  await page.getByRole("button", { name: "내용 확정" }).click();
  await expect(page.getByTestId("saved-line")).toContainText("45,000원");
  await expect(page.getByTestId("saved-line")).toContainText("승인 대기");
  await savedToList(page);
  await syncDevice(page);

  // 승인자: 승인이 풀린 것을 보고, 바뀐 금액을 확인한 뒤 다시 승인한다
  await syncDevice(approver);
  await approver.getByText("캠프 간식").click();
  await expect(approver.getByTestId("detail")).toContainText("45,000원");
  await expect(approver.getByTestId("detail")).toContainText("승인 전");
  await expect(approver.getByTestId("history")).toContainText("승인된 기록을 고쳐 승인이 풀렸습니다 (이전 승인: 박대표)");
  await expect(approver.getByTestId("history")).toContainText("김다온");
  await approver.getByRole("button", { name: "지출 목록으로" }).click();
  await approver.getByRole("button", { name: "검토 목록" }).click();
  await approver.getByRole("button", { name: "승인", exact: true }).click();
  await expect(approver.getByText("캠프 간식 45,000원을 승인했습니다.")).toBeVisible();
  await approver.getByRole("button", { name: "지출 목록으로" }).click();
  await syncDevice(approver);

  await syncDevice(page);
  await page.getByText("캠프 간식").click();
  await expect(page.getByTestId("detail")).toContainText("제출 김다온 · 승인 박대표");
  await expect(page.getByTestId("detail")).toContainText(/승인 서명박대표 기기/);
  await expect(page.getByTestId("approval-audit")).toHaveCount(0);
});

test("A-14 올린 사람이 같은 기기에서 역할과 이름만 바꿔 자기 지출을 승인하면, 승인 서명을 확인할 수 없다고 모든 기기에서 드러난다", async ({ page, browser }) => {
  test.setTimeout(150_000);
  await startOrg(page);
  await addManual(page, { date: "2026-12-20", amount: "42000", item: "캠프 간식" });
  await savedToList(page);
  const invite = await createSpace(page);
  // 설정에서 역할을 승인하는 사람으로, 이름을 다른 사람으로 바꾼다
  await page.getByRole("radio", { name: "승인하는 사람" }).click();
  await page.locator("#s-submitter").fill("가짜대표");
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await page.getByRole("button", { name: "검토 목록" }).click();
  await page.getByRole("button", { name: "승인", exact: true }).click();
  await expect(page.getByText("캠프 간식 42,000원을 승인했습니다.")).toBeVisible();
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await page.getByText("캠프 간식").click();
  await expect(page.getByTestId("detail")).toContainText("제출 김다온 · 승인 가짜대표");
  await expect(page.getByTestId("approval-audit")).toContainText("승인 서명을 확인할 수 없습니다");
  await expect(page.getByTestId("approval-audit")).toContainText("올린 기기와 승인한 기기가 같습니다");
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await syncDevice(page);

  // 진짜 승인자의 기기에서도 같은 경고가 보이고, 설정의 기기 목록에 한 기기가 두 역할을 한 것이 드러난다
  const approver = await join(browser, invite, "박대표", "승인하는 사람");
  await expect(approver.getByText("캠프 간식")).toBeVisible({ timeout: 30_000 });
  await approver.getByText("캠프 간식").click();
  await expect(approver.getByTestId("approval-audit")).toContainText("올린 기기와 승인한 기기가 같습니다");
  await approver.getByRole("button", { name: "지출 목록으로" }).click();
  await approver.getByRole("button", { name: "설정" }).click();
  await expect(approver.getByTestId("ledger")).toContainText("승인 서명을 확인할 수 없는 기록 1건");
  await expect(approver.getByTestId("ledger-member")).toHaveCount(1);
  await expect(approver.getByTestId("ledger-member")).toContainText("가짜대표");
});

test("A-15 마감 점검: 에이전트가 실패하면 직접 확인하라고 안내하고, 다시 맡기면 브리핑과 요청 문안을 받아 복사한다. 사진은 보내지 않는다", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const bodies: any[] = [];
  await page.route("**/api/agent/close", async (route) => {
    bodies.push(route.request().postDataJSON());
    if (bodies.length === 1) return route.fulfill({ ...ndjson, body: sseBody(started, { type: "RUN_ERROR", message: "Liner 크레딧이 부족합니다. 직접 입력으로 계속할 수 있습니다." }) });
    await route.fulfill({ ...ndjson, body: closeTurn });
  });
  await page.goto("/app");
  await page.getByRole("button", { name: "데모 데이터 불러오기" }).click();
  await page.getByRole("button", { name: "검토 목록" }).click();
  await expect(page.getByText("대표 박○○")).toBeVisible();
  await page.getByRole("button", { name: "마감 점검 맡기기" }).click();
  await expect(page.locator('.astryx-banner[data-status="error"]')).toContainText("Liner 크레딧이 부족합니다. 아래 목록에서 직접 확인할 수 있습니다.");
  // 실패해도 검토 목록은 그대로 쓸 수 있다
  await expect(page.getByText("보완이 필요한 1건")).toBeVisible();

  await page.getByRole("button", { name: "마감 점검 맡기기" }).click();
  await expect(page.getByTestId("briefing")).toContainText("교통비 1건에 증빙 보완이 남았습니다.");
  await expect(page.locator('.astryx-banner[data-status="error"]')).toHaveCount(0);
  await expect(page.getByText("교통비 12,500원 · 받는 사람 김○○")).toBeVisible();
  await page.getByRole("button", { name: "문안 복사" }).click();
  await expect(page.getByRole("button", { name: "복사했습니다" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("교통비 12,500원 건의 이체확인증을 금요일까지 첨부해 주세요.");
  await expect(page.getByRole("button", { name: "다시 점검" })).toBeVisible();

  // 보낸 내용: 이 사업의 기록 전체. 영수증 사진 대신 첨부 여부만 간다.
  const sent = bodies[1];
  expect(sent.state.project).toBe("자원봉사자 워크숍");
  expect(sent.state.records.map((r: any) => [r.item, r.status, r.evidence.image])).toEqual([["인쇄물", "done", "attached"], ["교통비", "needs_evidence", undefined]]);
  expect(JSON.stringify(sent)).not.toContain("data:image");
  expect(sent.tools).toEqual([]);

  // 점검 뒤에 기록이 바뀌면(증빙 보완) 지난 브리핑은 지워진다
  await page.getByRole("button", { name: "보완", exact: true }).click();
  await page.locator("#alt-reason").fill("강사 계좌로 직접 이체");
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByTestId("briefing")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "마감 점검 맡기기" })).toBeVisible();
});

test("A-16 승인자가 사유를 적어 되돌리면 Liner로 찾은 관련 공개 지침이 근거로 붙고, 올린 사람이 사유와 근거를 보고 고쳐 다시 올리면 승인까지 간다", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const approver = await team(page, browser);
  const bodies: any[] = [];
  await approver.route("**/api/agent/return", async (route) => {
    bodies.push(route.request().postDataJSON());
    if (bodies.length === 1) return route.fulfill({ ...ndjson, body: sseBody(started, { type: "RUN_ERROR", message: "Liner 크레딧이 부족합니다. 직접 입력으로 계속할 수 있습니다." }) });
    await route.fulfill({ ...ndjson, body: returnTurn });
  });
  const REASON = "3만원이 넘는데 간이영수증도 없습니다. 카드전표를 첨부해 주세요. 문의 010-1234-5678";

  // 올리는 사람 기기에는 승인하거나 되돌리는 칸이 없다
  await page.getByText("캠프 간식").click();
  await expect(page.getByTestId("detail")).toBeVisible();
  await expect(page.getByTestId("decide")).toHaveCount(0);
  await page.getByRole("button", { name: "지출 목록으로" }).click();

  // 승인자: 사유 없이는 되돌리지 못하고, 근거도 찾지 않는다
  await approver.getByText("캠프 간식").click();
  const decide = approver.getByTestId("decide");
  await decide.getByRole("button", { name: "되돌리기" }).click();
  await expect(decide).toContainText("되돌리는 사유를 적어 주세요");
  expect(bodies).toHaveLength(0);

  // 사유를 적어 되돌린다. 근거 찾기가 실패해도 되돌린 것은 저장되어 있다.
  await approver.locator("#return-reason").fill(REASON);
  await decide.getByRole("button", { name: "되돌리기" }).click();
  await expect(approver.locator("main")).toContainText("캠프 간식 42,000원을 되돌렸습니다. 김다온 님에게 사유가 전해집니다.");
  const card = approver.getByTestId("return-grounds");
  await expect(card.locator('.astryx-banner[data-status="error"]')).toContainText("Liner 크레딧이 부족합니다. 되돌린 것은 저장되었습니다. 근거는 다시 찾을 수 있습니다.");
  await expect(approver.locator("main")).toContainText(`확인할 항목: 박대표 님이 되돌렸습니다. 사유: ${REASON}`);
  await expect(approver.getByTestId("decide")).toHaveCount(0);

  // 다시 찾으면 사유와 관련된 공개 지침이 출처와 함께 붙는다
  await card.getByRole("button", { name: "근거 다시 찾기" }).click();
  await expect(card.getByLabel("에이전트가 한 일")).toContainText("공개 지침을 검색했습니다 (2건)");
  await expect(card.getByTestId("ground")).toHaveCount(1);
  await expect(card.getByTestId("ground")).toContainText("3만원을 넘는 지출은 카드전표나 세금계산서 같은 적격증빙을 갖추도록 안내되어 있습니다.");
  await expect(card.getByTestId("ground")).toContainText("지원사업 회계 처리 안내 · example.go.kr · 2026-04-15");
  await expect(card.getByRole("link", { name: "출처" })).toHaveAttribute("href", "https://example.go.kr/guide");
  await expect(card.locator('.astryx-banner[data-status="error"]')).toHaveCount(0);
  await expect(card.getByRole("button", { name: /근거/ })).toHaveCount(0);
  // 에이전트에 보낸 것: 사유(전화번호는 가림)와 지출 요약. 사람 이름과 사진은 보내지 않는다.
  const sent = bodies[1];
  expect(sent.state.reason).toBe("3만원이 넘는데 간이영수증도 없습니다. 카드전표를 첨부해 주세요. 문의 [전화번호 가림]");
  expect(sent.state.record).toMatchObject({ date: "2026-12-20", item: "캠프 간식", amount: 42000, payment: "개인 선결제" });
  expect(JSON.stringify(sent)).not.toContain("김다온");
  expect(JSON.stringify(sent)).not.toContain("010-1234-5678");
  expect(sent.context.map((c: any) => c.value)).toEqual(["다온 나눔모임"]);
  if (process.env.SHOTS) await approver.screenshot({ path: "test-results/shot-return-grounds.png", fullPage: true });
  await approver.getByRole("button", { name: "지출 목록으로" }).click();
  await syncDevice(approver);

  // 올린 사람: 되돌려진 것과 사유, 근거를 본다
  await syncDevice(page);
  await expect(page.locator("main")).toContainText("박대표 님이 1건을 되돌렸습니다. 사유를 확인해 주세요.");
  await page.getByText("캠프 간식").click();
  await expect(page.locator("main")).toContainText(`확인할 항목: 박대표 님이 되돌렸습니다. 사유: ${REASON}`);
  await expect(page.getByTestId("return-grounds").getByTestId("ground")).toContainText("적격증빙을 갖추도록 안내되어 있습니다.");
  await expect(page.getByTestId("history")).toContainText("되돌렸습니다. 사유: 3만원이 넘는데");
  if (process.env.SHOTS) await page.screenshot({ path: "test-results/shot-returned-detail.png", fullPage: true });
  // 고쳐서 다시 확정하면 승인 대기로 돌아가고, 되돌림 표시와 근거는 사라진다
  await page.getByRole("button", { name: "수정", exact: true }).click();
  await page.locator("#f-purpose").fill("참가자 간식, 카드전표 첨부");
  await page.getByRole("button", { name: "내용 확정" }).click();
  await expect(page.getByTestId("saved-line")).toContainText("승인 대기");
  await savedToList(page);
  await page.getByText("캠프 간식").click();
  await expect(page.getByTestId("detail")).toBeVisible();
  await expect(page.getByTestId("return-grounds")).toHaveCount(0);
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await syncDevice(page);

  // 승인자: 다시 올라온 건을 승인한다
  await syncDevice(approver);
  await approver.getByRole("button", { name: "검토 목록" }).click();
  await approver.getByRole("button", { name: "승인", exact: true }).click();
  await expect(approver.getByText("캠프 간식 42,000원을 승인했습니다.")).toBeVisible();
});
