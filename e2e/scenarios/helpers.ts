// 역할별 시나리오 테스트가 함께 쓰는 동작. 화면에서 사람이 하는 순서 그대로 누른다.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { act, agentState, finished, ndjson, sseBody, started } from "../mocks";

export const MOBILE = { viewport: { width: 390, height: 844 }, locale: "ko-KR" };
export const ORG = { org: "다온 나눔모임", me: "김다온", approver: "박대표", project: "겨울 캠프" };

export interface Entry {
  date: string;
  amount: string;
  item: string;
  /** 결제 방식 이름: 조직카드, 계좌이체, 개인 선결제, 현금 */
  pay?: string;
  project?: string;
  merchant?: string;
  purpose?: string;
  payer?: string;
  reimb?: "환급 필요" | "필요 없음";
  /** 영수증이 없는 사유. null이면 비워 둔다(증빙 보완으로 저장됨). */
  reason?: string | null;
}

/**
 * 발견된 문제를 적어 둔 테스트에 붙인다: "이렇게 되어야 한다"를 적었고 지금은 실패한다.
 * 평소에는 실패해야 통과로 치고, 고쳐지면 "예상과 달리 통과"로 알려 주니 그때 이 표시를 지운다.
 * SHOW_KNOWN=1 을 주면 표시를 끄고 실제 실패 내용을 보여 준다.
 */
export const knownIssue = (reason: string) => test.fail(!process.env.SHOW_KNOWN, reason);

/** 개발 서버의 Next 오류 표시(화면 왼쪽 아래)가 버튼을 가리지 않게 한다. 배포본에는 없는 것이다. */
export async function hideDevOverlay(page: Page) {
  await page.addInitScript(() => {
    const add = () => { const s = document.createElement("style"); s.textContent = "nextjs-portal{display:none!important}"; document.documentElement.appendChild(s); };
    if (document.documentElement) add(); else document.addEventListener("DOMContentLoaded", add);
  });
}

/** 처음 방문한 총무가 "우리 단체로 시작하기"로 시작한다. */
export async function startOrg(page: Page, o = ORG) {
  await hideDevOverlay(page);
  await page.goto("/app");
  await page.locator("#s-org").fill(o.org);
  await page.locator("#s-submitter").fill(o.me);
  await page.locator("#s-approver").fill(o.approver);
  await page.locator("#s-project").fill(o.project);
  await page.getByRole("button", { name: "시작하기" }).click();
  await expect(page.getByText(`${o.org} · ${o.me}`)).toBeVisible();
}

/** 직접 입력 화면의 칸을 채운다. */
export async function fillFields(page: Page, e: Partial<Entry>) {
  if (e.date) await page.locator("#f-date").fill(e.date);
  if (e.amount !== undefined) await page.locator("#f-amount").fill(e.amount);
  if (e.merchant) await page.locator("#f-merchant").fill(e.merchant);
  if (e.item) await page.locator("#f-item").fill(e.item);
  if (e.pay) {
    await page.locator("#f-pay").click();
    await page.getByRole("option", { name: e.pay }).click();
  }
  if (e.project) await page.locator("#f-project").fill(e.project);
  if (e.purpose) await page.locator("#f-purpose").fill(e.purpose);
  if (e.payer) await page.locator("#q-payer").fill(e.payer);
  if (e.reimb) await page.getByRole("radio", { name: e.reimb }).click();
}

/** 영수증 없이 직접 입력해 확정한다. 끝나면 "저장 완료" 화면에 있다. */
export async function addManual(page: Page, e: Entry) {
  await page.getByRole("button", { name: "+ 지출 추가" }).click();
  await page.getByRole("button", { name: "영수증이 없어요" }).click();
  if (e.reason !== null) await page.locator("#alt-reason").fill(e.reason ?? "현장 현금 결제로 영수증 미발급");
  await page.getByRole("button", { name: "직접 입력", exact: true }).click();
  await fillFields(page, { pay: "현금", project: ORG.project, ...e });
  await page.getByRole("button", { name: "내용 확정" }).click();
  await expect(page.getByTestId("saved-line")).toContainText(e.item);
}

/** 에이전트가 묻지 않고 한 번에 끝내는 응답. 영수증에서 읽은 값을 record로 준다. */
export const agentDone = (record: Record<string, unknown>, summary = "") =>
  sseBody(
    started,
    act("update_record", "기록을 채웠습니다", "일자, 금액, 항목, 결제 방식"),
    act("finish", "정리를 마쳤습니다"),
    { type: "STATE_SNAPSHOT", snapshot: { ...agentState, asks: 0, record, aiFields: Object.keys(record), summary, checklist: [], sources: [] } },
    finished({ result: { status: "done" } }),
  );

/** 가상 영수증 사진을 올리고 한 줄을 가린 뒤 에이전트에게 맡겨 확정한다. 끝나면 "저장 완료" 화면에 있다. */
export async function addReceipt(page: Page, record: Record<string, unknown>, summary = "") {
  await page.unroute("**/api/agent/expense");
  await page.route("**/api/agent/expense", (route) => route.fulfill({ ...ndjson, body: agentDone(record, summary) }));
  await page.getByRole("button", { name: "+ 지출 추가" }).click();
  await page.getByRole("button", { name: "가상 영수증 사용" }).click();
  await expect(page.getByAltText("올린 영수증 미리보기")).toBeVisible();
  await page.getByRole("button", { name: "다음: 가릴 부분 확인" }).click();
  await page.getByRole("button", { name: "가림 상자 추가" }).click();
  await page.getByRole("button", { name: "에이전트에게 맡기기" }).click();
  await page.getByRole("button", { name: "내용 확정" }).click();
  await expect(page.getByTestId("saved-line")).toContainText(String(record.item));
}

/** "저장 완료" 화면에서 지출 목록으로 돌아간다. */
export async function savedToList(page: Page) {
  await page.getByRole("button", { name: "검토 목록 보기" }).click();
  await page.getByRole("button", { name: "지출 목록으로" }).click();
}

/** 목록 화면에서 직접 동기화하고, 그 동기화가 끝날 때까지 기다린다. */
export async function syncDevice(p: Page) {
  const status = p.getByTestId("sync-status");
  const before = Number(await status.getAttribute("data-sync-count"));
  await p.getByRole("button", { name: "동기화", exact: true }).click();
  await expect.poll(async () => Number(await status.getAttribute("data-sync-count")), { timeout: 60_000 }).toBeGreaterThan(before);
}

/** 목록 화면에서 단체 공간을 만든다. 끝나면 설정 화면에 있고, 초대 링크를 돌려준다. */
export async function createSpace(page: Page): Promise<string> {
  await page.getByRole("button", { name: "설정" }).click();
  await page.getByRole("button", { name: "단체 공간 만들기" }).click();
  await expect(page.locator("#invite-link")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("workspace")).toContainText(/동기화했습니다|마지막 동기화/, { timeout: 30_000 });
  return page.locator("#invite-link").inputValue();
}

/** 설정 화면에서 후원자용 보기를 열고 링크를 돌려준다. */
export async function openSponsorView(page: Page): Promise<string> {
  await page.getByRole("radio", { name: "열림" }).click();
  await expect(page.locator("#viewer-link")).toHaveValue(/\/v#[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{40,}$/);
  return page.locator("#viewer-link").inputValue();
}

/** 다른 기기(새 브라우저)에서 초대 링크로 참여한다. 끝나면 목록 화면에 있다. */
export async function join(browser: Browser, invite: string, name: string, role: "기록을 올리는 사람" | "승인하는 사람"): Promise<Page> {
  const p = await (await browser.newContext(MOBILE)).newPage();
  await p.goto(invite);
  await expect(p.getByRole("heading", { name: "초대받은 단체 공간에 참여합니다" })).toBeVisible();
  await p.locator("#j-name").fill(name);
  await p.getByRole("radio", { name: role }).click();
  await p.getByRole("button", { name: "참여하기" }).click();
  await expect(p.getByTestId("sync-status")).toBeVisible({ timeout: 30_000 });
  return p;
}

/** 후원자: 저장된 것이 없는 새 브라우저에서 링크만 연다. */
export async function sponsorOpens(browser: Browser, link: string): Promise<Page> {
  const p = await (await browser.newContext(MOBILE)).newPage();
  await p.goto(link);
  return p;
}
