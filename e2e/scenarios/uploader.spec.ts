// 올리는 사람(총무·재정 담당) 시나리오. 번호는 docs/scenario-tests.md 의 시나리오 번호와 같다.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { act, askTurn, finished, ndjson, sseBody, started } from "../mocks";
import { addManual, agentDone, createSpace, fillFields, join, knownIssue, ORG, savedToList, startOrg, syncDevice } from "./helpers";

const RECEIPT = { date: "2026-12-20", amount: 42000, merchant: "한빛마트", item: "캠프 간식", paymentMethod: "org_card", project: ORG.project, budgetCategory: "회의·행사비", purpose: "참가자 간식 구매", payer: "단체 카드", reimbursement: "not_needed" };

test("U-11 사진도 PDF도 아닌 파일은 받지 않고 이유를 알려 준다. 사진을 고르면 다음으로 갈 수 있다", async ({ page }) => {
  await startOrg(page);
  await page.getByRole("button", { name: "+ 지출 추가" }).click();
  const next = page.getByRole("button", { name: "다음: 가릴 부분 확인" });
  await expect(next).toBeDisabled();
  await page.locator("#file").setInputFiles({ name: "정산표.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("x") });
  await expect(page.locator('.astryx-banner[data-status="error"]')).toContainText("사진 파일(JPG, PNG 등)이나 PDF만 올릴 수 있습니다.");
  await expect(next).toBeDisabled();
  await page.locator("#file").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: readFileSync("public/demo-receipt.png") });
  await expect(page.getByAltText("올린 영수증 미리보기")).toBeVisible();
  await expect(page.locator('.astryx-banner[data-status="error"]')).toHaveCount(0);
  await expect(next).toBeEnabled();
  // 그만두고 버리면 아무것도 저장되지 않는다 (사진을 골랐으므로 한 번 묻는다)
  await page.getByRole("button", { name: "그만두기" }).click();
  await page.getByRole("button", { name: "버리고 나가기" }).click();
  await expect(page.getByText("이 사업에는 아직 기록이 없습니다.")).toBeVisible();
});

test("U-12 메모의 전화번호·주민번호는 가려서 보내고, 질문에 답하지 않고 넘어가도 끝까지 진행되며, AI가 잘못 읽은 금액은 고쳐서 확정한다", async ({ page }) => {
  const bodies: any[] = [];
  await page.route("**/api/agent/expense", async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ ...ndjson, body: bodies.length === 1 ? askTurn : agentDone({ ...RECEIPT, amount: 4200 }, "겨울 캠프 참가자 간식 구매.") });
  });
  await startOrg(page);
  await page.getByRole("button", { name: "+ 지출 추가" }).click();
  await page.locator("#file").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: readFileSync("public/demo-receipt.png") });
  await expect(page.getByAltText("올린 영수증 미리보기")).toBeVisible();
  await page.locator("#memo").fill("간식. 문의 010-1234-5678, 주민 900101-1234567");
  await page.getByRole("button", { name: "다음: 가릴 부분 확인" }).click();
  // 가림 상자는 되돌릴 수 있다
  await page.getByRole("button", { name: "가림 상자 추가" }).click();
  await page.getByRole("button", { name: "가림 상자 추가" }).click();
  await page.getByRole("button", { name: "되돌리기" }).click();
  await expect(page.getByText("가린 상자 1개")).toBeVisible();
  await page.getByRole("button", { name: "에이전트에게 맡기기" }).click();

  await expect(page.getByTestId("question")).toHaveCount(2);
  const sent = bodies[0].messages[0].content[0].text;
  expect(sent).toBe("간식. 문의 [전화번호 가림], 주민 [주민번호 가림]");
  expect(JSON.stringify(bodies[0])).not.toContain("010-1234-5678");
  expect(JSON.stringify(bodies[0])).not.toContain("900101-1234567");
  // 단체 이름과 보고 있는 사업은 맥락으로 함께 간다
  expect(bodies[0].context.map((c: any) => c.value)).toEqual([ORG.org, ORG.project]);

  // 아무것도 답하지 않고 넘어간다
  await page.getByRole("button", { name: "답하고 계속" }).click();
  await expect(page.getByTestId("bundle")).toContainText("12/20 · 캠프 간식 · 4,200원");
  const tool = bodies[1].messages.find((m: any) => m.role === "tool");
  expect(JSON.parse(tool.content)).toEqual({ answers: {}, note: "사용자가 답하지 않고 넘어갔습니다. 다시 묻지 말고 진행하세요." });

  // 금액을 잘못 읽었다: 수정에서 고치면 AI 초안 표시가 사라지고, 고친 값으로 저장된다
  await page.getByRole("button", { name: "수정", exact: true }).click();
  const hint = page.getByText("AI가 채운 초안입니다. 틀리면 고쳐 주세요.");
  const before = await hint.count();
  expect(before).toBeGreaterThan(0);
  await page.locator("#f-amount").fill("42,000원");
  await expect(page.locator("#f-amount")).toHaveValue("42000");
  await expect(hint).toHaveCount(before - 1);
  await page.getByRole("button", { name: "내용 확정" }).click();
  await expect(page.getByTestId("saved-line")).toContainText("12/20 · 캠프 간식 · 42,000원");
  await expect(page.getByTestId("saved-line")).toContainText("영수증 첨부");
  await expect(page.getByTestId("saved-line")).toContainText("승인 대기");
});

test("U-13 에이전트를 쓸 수 없을 때(연결 끊김, 요청 몰림): 이유를 알려 주고, 다시 시도하거나 직접 입력으로 이어 갈 수 있다. 올린 영수증은 그대로 남는다", async ({ page }) => {
  let n = 0;
  await page.route("**/api/agent/expense", async (route) => {
    n++;
    if (n === 1) return route.abort("internetdisconnected");
    if (n === 2) return route.fulfill({ status: 429, contentType: "application/json", headers: { "Retry-After": "600" }, body: JSON.stringify({ error: "요청이 많습니다." }) });
    return route.fulfill({ ...ndjson, body: sseBody(started, act("update_record", "기록을 채웠습니다"), { type: "RUN_ERROR", message: "Liner 응답이 늦어 중단했습니다. 직접 입력으로 계속할 수 있습니다." }) });
  });
  await startOrg(page);
  await page.getByRole("button", { name: "+ 지출 추가" }).click();
  await page.getByRole("button", { name: "가상 영수증 사용" }).click();
  await page.getByRole("button", { name: "다음: 가릴 부분 확인" }).click();
  await page.getByRole("button", { name: "에이전트에게 맡기기" }).click();
  const error = page.locator('.astryx-banner[data-status="error"]');
  await expect(error).toContainText("네트워크에 연결하지 못했습니다. 직접 입력으로 계속할 수 있습니다.");
  await page.getByRole("button", { name: "다시 시도" }).click();
  await expect(error).toContainText("요청이 많아 에이전트가 잠시 쉬고 있습니다");
  await page.getByRole("button", { name: "다시 시도" }).click();
  await expect(error).toContainText("Liner 응답이 늦어 중단했습니다");
  expect(n).toBe(3);

  await page.getByRole("button", { name: "직접 입력으로 계속" }).click();
  await expect(error).toHaveCount(0);
  await fillFields(page, { date: "2026-12-20", amount: "42000", item: "캠프 간식", pay: "조직카드", project: ORG.project });
  await page.getByRole("button", { name: "내용 확정" }).click();
  await expect(page.getByTestId("saved-line")).toContainText("영수증 첨부");
  await expect(page.getByTestId("saved-line")).toContainText("승인 대기");
  // 결산보고서에서 가린 사진과 원본을 모두 볼 수 있다
  await page.getByRole("button", { name: "검토 목록 보기" }).click();
  await page.getByRole("button", { name: "결산보고서 보기" }).click();
  await expect(page.getByTestId("receipt")).toHaveCount(1);
  await expect(page.getByTestId("receipt").getByRole("radio", { name: "원본" })).toBeVisible();
});

test("U-14 개인 카드로 먼저 낸 지출: 환급이 필요하다고 적으면 남은 확인과 결산보고서 환급 대상, CSV에 그대로 나온다", async ({ page }) => {
  await startOrg(page);
  await addManual(page, { date: "2026-12-20", amount: "42000", item: "캠프 간식", pay: "개인 선결제", payer: "김다온", reimb: "환급 필요", reason: "간이영수증 분실" });
  await expect(page.getByTestId("saved-line")).toContainText("개인 선결제 · 대체 증빙");
  await expect(page.getByText("· 환급 여부와 승인자 확인")).toBeVisible();
  await page.getByRole("button", { name: "지출 하나 더 추가" }).click();
  await page.getByRole("button", { name: "그만두기" }).click();
  await addManual(page, { date: "2026-12-21", amount: "9000", item: "생수", pay: "조직카드" });
  await page.getByRole("button", { name: "검토 목록 보기" }).click();
  await page.getByRole("button", { name: "결산보고서 보기" }).click();

  const main = page.locator("main");
  await expect(page.locator("#report-total")).toHaveText("51,000원");
  await expect(main).toContainText("지출 기간 2026-12-20 ~ 2026-12-21");
  // 6. 환급 대상: 결제자, 항목, 금액, 승인 전
  const reimb = page.getByRole("row").filter({ hasText: "김다온" }).filter({ hasText: "승인 전" });
  await expect(reimb).toContainText("캠프 간식");
  await expect(reimb).toContainText("42,000원");
  await expect(reimb).toContainText("승인 전");
  // 자동으로 쓴 요약 문장
  await expect(main).toContainText("겨울 캠프 캠프 간식 지출. 김다온 개인 선결제, 환급 요청.");

  const [csv] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "CSV 내려받기" }).click()]);
  expect(csv.suggestedFilename()).toBe("겨울 캠프_지출내역.csv");
  const text = readFileSync(await csv.path(), "utf8");
  expect(text.charCodeAt(0)).toBe(0xfeff); // 엑셀에서 한글이 깨지지 않게
  const lines = text.slice(1).trim().split("\r\n");
  expect(lines).toHaveLength(4);
  expect(lines[1]).toContain("2026-12-20,캠프 간식,42000,겨울 캠프");
  expect(lines[1]).toContain("개인 선결제,김다온,환급 필요,대체 증빙(이체확인증),승인 대기,환급 여부와 승인자 확인");
  expect(lines[3]).toMatch(/^합계,,51000/);
});

test("U-15 사유도 금액도 없이 저장하면 무엇이 남았는지 알려 주고, 검토 목록에서 하나씩 채워 승인 대기까지 간다", async ({ page }) => {
  await startOrg(page);
  await addManual(page, { date: "2026-12-20", amount: "", item: "강사 교통비", pay: "계좌이체", reason: null });
  await expect(page.locator('.astryx-banner[data-status="success"]')).toContainText("증빙 보완이 필요합니다.");
  await expect(page.getByTestId("saved-line")).toContainText("증빙 보완");
  await expect(page.getByText("· 이체확인증 또는 대체 증빙 첨부")).toBeVisible();
  await expect(page.getByText("· 필수 정보 입력: 금액")).toBeVisible();

  // 1) 증빙 보완
  await page.getByRole("button", { name: "검토 목록 보기" }).click();
  await expect(page.getByText("보완이 필요한 1건")).toBeVisible();
  await page.getByRole("button", { name: "보완", exact: true }).click();
  await page.locator("#alt-reason").fill("강사 계좌로 직접 이체, 이체확인증 보관");
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByText("증빙을 보완했습니다.")).toBeVisible();
  // 2) 아직 금액이 없어 초안이다. 승인 버튼은 나오지 않는다.
  await expect(page.getByText("필수 정보 입력: 금액")).toBeVisible();
  await expect(page.getByRole("button", { name: "승인", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "수정", exact: true }).click();
  await page.locator("#f-amount").fill("30000");
  await page.getByRole("button", { name: "내용 확정" }).click();
  await expect(page.getByTestId("saved-line")).toContainText("12/20 · 강사 교통비 · 30,000원");
  await expect(page.getByTestId("saved-line")).toContainText("승인 대기");
  // 새로고침해도 남아 있다
  await page.reload();
  await expect(page.getByText("승인 대기", { exact: true })).toHaveCount(1);
  await expect(page.getByText("30,000원").first()).toBeVisible();
});

test("U-16 두 사람이 각자 기기에서 같은 영수증을 올리면, 나중에 올리는 사람에게 누가 이미 올렸는지 알려 주고 양쪽 목록에 중복 확인이 뜬다", async ({ page, browser }) => {
  test.setTimeout(150_000);
  await startOrg(page);
  await addManual(page, { date: "2026-12-20", amount: "15000", item: "캠프 간식", merchant: "한빛마트" });
  await savedToList(page);
  const invite = await createSpace(page);

  // 함께 장을 본 봉사자가 자기 기기에서 같은 영수증을 올린다
  const other = await join(browser, invite, "이봉사", "기록을 올리는 사람");
  await expect(other.getByText("캠프 간식")).toBeVisible({ timeout: 30_000 });
  await other.getByRole("button", { name: "+ 지출 추가" }).click();
  await other.getByRole("button", { name: "영수증이 없어요" }).click();
  await other.locator("#alt-reason").fill("영수증은 총무가 보관");
  await other.getByRole("button", { name: "직접 입력", exact: true }).click();
  await fillFields(other, { date: "2026-12-20", amount: "15000", item: "간식 구입", merchant: "(주)한빛 마트", pay: "현금", project: ORG.project });
  await expect(other.getByTestId("dup-warning")).toContainText("12/20 캠프 간식 15,000원 (김다온)");
  // 경고는 막지 않는다
  await other.getByRole("button", { name: "내용 확정" }).click();
  await savedToList(other);
  await expect(other.getByText(/· 중복 확인$/)).toHaveCount(2);
  await syncDevice(other);

  // 총무 기기에도 표시가 뜨고, 상대가 올린 건을 지우면 양쪽에서 표시가 사라진다
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await syncDevice(page);
  await expect(page.getByText(/· 중복 확인$/)).toHaveCount(2);
  await page.getByText("간식 구입").click();
  await expect(page.getByTestId("detail")).toContainText("제출 이봉사");
  await expect(page.getByTestId("dup-warning")).toContainText("캠프 간식 15,000원 (김다온)");
  await page.getByRole("button", { name: "삭제", exact: true }).click();
  await page.getByRole("button", { name: "삭제 확인" }).click();
  await expect(page.getByText(/· 중복 확인$/)).toHaveCount(0);
  await syncDevice(page);
  await syncDevice(other);
  await expect(other.getByText("간식 구입")).toHaveCount(0);
  await expect(other.getByText(/· 중복 확인$/)).toHaveCount(0);
});

test("U-17 행사 뒤 영수증 여러 장: 사진 아닌 파일은 빼고, 실패한 장만 다시 맡기고, 같은 영수증으로 보이는 초안은 한꺼번에 확정에서 남겨 둔다", async ({ page }) => {
  const png = readFileSync("public/demo-receipt.png");
  let n = 0;
  await page.route("**/api/agent/expense", async (route) => {
    const body = route.request().postDataJSON();
    const i = ++n;
    // 두 번째로 읽는 장은 실패한다. 나머지는 같은 날짜·같은 금액으로 읽힌다(같은 영수증을 두 번 찍은 경우).
    if (i === 2) return route.fulfill({ ...ndjson, body: sseBody(started, { type: "RUN_ERROR", message: "Liner 응답이 늦어 중단했습니다. 직접 입력으로 계속할 수 있습니다." }) });
    const record = { ...body.state.record, date: "2026-12-20", item: `준비물 ${i}`, paymentMethod: "org_card", amount: i === 4 ? 7000 : 5000 };
    await route.fulfill({ ...ndjson, body: sseBody(started, act("update_record", "기록을 채웠습니다"), { type: "STATE_SNAPSHOT", snapshot: { ...body.state, record, aiFields: ["date", "item", "paymentMethod", "amount"], summary: `준비물 ${i} 구입.`, checklist: [], sources: [] } }, finished()) });
  });
  await startOrg(page);
  await page.getByRole("button", { name: "영수증 여러 장 올리기" }).click();
  await page.locator("#bulk-files").setInputFiles([
    ...["a.png", "b.png", "c.png"].map((name) => ({ name, mimeType: "image/png", buffer: png })),
    { name: "정산표.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("x") },
  ]);
  await expect(page.getByTestId("bulk-list")).toContainText("c.png");
  await expect(page.getByTestId("bulk-list")).not.toContainText("정산표");
  await page.getByRole("button", { name: "3장 에이전트에게 맡기기" }).click();
  await expect(page.getByText("2장을 초안으로 정리했습니다.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("bulk-list")).toContainText("실패");
  await expect(page.getByTestId("bulk-list")).toContainText("다시 시도하거나 한 장씩 올려 주세요.");

  // 실패한 한 장만 다시 맡긴다
  await page.getByRole("button", { name: "1장 에이전트에게 맡기기" }).click();
  await expect(page.getByText("3장을 초안으로 정리했습니다.")).toBeVisible({ timeout: 30_000 });
  expect(n).toBe(4);
  await page.getByRole("button", { name: "지출 목록으로" }).click();
  await expect(page.getByText("초안", { exact: true })).toHaveCount(3);
  await expect(page.getByText(/· 중복 확인$/)).toHaveCount(2);

  // 한꺼번에 확정: 같은 영수증일 수 있는 두 장 중 한 장은 초안으로 남긴다
  await page.getByRole("button", { name: "초안 3건 한꺼번에 확정" }).click();
  await expect(page.getByText("2건을 확정했습니다. 승인자 확인을 기다립니다. 1건은 같은 영수증일 수 있어 초안으로 남겼습니다. 열어서 확인해 주세요.")).toBeVisible();
  await expect(page.getByText("승인 대기", { exact: true })).toHaveCount(2);
  await expect(page.getByText("초안", { exact: true })).toHaveCount(1);
  // 남은 초안을 열어 보면 무엇과 겹치는지 보이고, 지우면 정리된다
  await page.getByText("초안", { exact: true }).click();
  await expect(page.getByTestId("dup-warning")).toContainText("5,000원");
  await page.getByRole("button", { name: "삭제", exact: true }).click();
  await page.getByRole("button", { name: "삭제 확인" }).click();
  await expect(page.getByText(/· 중복 확인$/)).toHaveCount(0);
  await expect(page.getByText("12,000원")).toBeVisible(); // 합계 5,000 + 7,000
});

test("U-18 여러 장을 고를 때 사진도 PDF도 아닌 파일이 빠졌으면 몇 개가 빠졌는지 알려 준다", async ({ page }) => {
  await startOrg(page);
  await page.getByRole("button", { name: "영수증 여러 장 올리기" }).click();
  await page.locator("#bulk-files").setInputFiles([
    { name: "a.png", mimeType: "image/png", buffer: readFileSync("public/demo-receipt.png") },
    { name: "정산표.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("x") },
  ]);
  await expect(page.getByTestId("bulk-list")).toContainText("a.png");
  await expect(page.locator('.astryx-banner[data-status="error"]')).toContainText("1개는 빠졌습니다.");
});

test("U-19 [발견된 문제] 가상 영수증을 불러오는 사이에 적은 메모는 지워지지 않아야 한다", async ({ page }) => {
  knownIssue("가상 영수증을 다 불러온 뒤, 버튼을 누를 때의 빈 메모를 기준으로 예시 메모를 넣어 그 사이에 적은 메모를 덮어쓴다 (useDemoReceipt). 데모용 버튼에서만 생긴다.");
  await page.route("**/demo-receipt.png", async (route) => { await new Promise((r) => setTimeout(r, 800)); await route.continue(); });
  await startOrg(page);
  await page.getByRole("button", { name: "+ 지출 추가" }).click();
  await page.getByRole("button", { name: "가상 영수증 사용" }).click();
  await page.locator("#memo").fill("참가자 간식, 개인 카드로 결제");
  await expect(page.getByAltText("올린 영수증 미리보기")).toBeVisible();
  await expect(page.locator("#memo")).toHaveValue("참가자 간식, 개인 카드로 결제");
});
