// 화면 상태도와 화면 이동을 브라우저에서 따라 걷는다.
// 그림은 lib/system-map.ts, 걸을 길은 tests/ui-scenarios.ts에 있고, 여기에는 "한 걸음을 실제로 어떻게 떼는지"만 있다.
// 한 걸음마다 떠나는 상태와 도착한 상태를 화면에서 확인한다.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { JOB_FLOW, NAVIGATION, STATE_DIAGRAMS, diagram, transitionsOf } from "../lib/system-map";
import { NAV_SCENARIOS, UI_SCENARIOS, navStep, type PathScenario } from "../tests/ui-scenarios";
import { act, askTurn, closeTurn, doneTurn, ndjson, sseBody, started } from "./mocks";

const errorTurn = sseBody(started, { type: "RUN_ERROR", message: "Liner 크레딧이 부족합니다. 직접 입력으로 계속할 수 있습니다.", code: "insufficient_quota" });

/** 에이전트 응답을 붙잡아 두었다가 테스트가 풀어 준다. "실행 중" 상태를 화면에서 확인하려면 필요하다. */
async function gate(page: Page) {
  const waiting: ((body: string) => void)[] = [];
  const bodies: any[] = [];
  await page.route("**/api/agent/expense", async (route) => {
    bodies.push(route.request().postDataJSON());
    const body = await new Promise<string>((res) => waiting.push(res));
    await route.fulfill({ ...ndjson, body });
  });
  return {
    bodies,
    async release(body: string | ((request: any) => string)) {
      await expect.poll(() => waiting.length, { message: "에이전트 요청이 오지 않았습니다" }).toBeGreaterThan(0);
      waiting.shift()!(typeof body === "string" ? body : body(bodies.at(-1)));
    },
  };
}
type Gate = Awaited<ReturnType<typeof gate>>;
const click = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const h1 = (page: Page, name: string | RegExp) => expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
async function demo(page: Page) {
  await page.goto("/app");
  await click(page, "데모 데이터 불러오기");
  await expect(page.getByRole("button", { name: "+ 지출 추가" })).toBeVisible();
}

/** 시나리오의 길을 따라 걷는다: 걸음마다 떠나는 상태를 확인하고, 행동하고, 도착한 상태를 확인한다. */
async function walk(id: string, s: PathScenario, at: Record<string, () => Promise<void>>, go: Record<string, () => Promise<void>>) {
  const all = transitionsOf(diagram(id));
  for (const step of s.path) {
    const t = all.find((x) => x.id === step)!;
    await test.step(`${t.from} —${t.label}→ ${t.to}`, async () => {
      if (t.from !== "start") await at[t.from]();
      await go[step]();
      await at[t.to]();
    });
  }
}

/* ================= 지출 추가 화면 ================= */

test.describe("상태도: 지출 추가 화면 [add-flow]", () => {
  for (const s of UI_SCENARIOS["add-flow"]) {
    test(`${s.id} ${s.title}`, async ({ page }) => {
      const g = await gate(page);
      await demo(page);
      const at: Record<string, () => Promise<void>> = {
        upload: () => h1(page, "지출 추가"),
        mask: () => h1(page, "가릴 부분 확인"),
        alt: () => h1(page, "대체 증빙"),
        running: async () => { await h1(page, "에이전트가 정리 중"); await expect(page.locator(".log li.run")).toBeVisible(); },
        ask: async () => { await expect(page.getByTestId("question").first()).toBeVisible(); await expect(page.locator(".log li.run")).toHaveCount(0); },
        bundle: async () => { await h1(page, "증빙 묶음"); await expect(page.getByTestId("bundle")).toBeVisible(); },
        failed: async () => { await expect(page.getByRole("button", { name: "다시 시도" })).toBeVisible(); await expect(page.locator('.astryx-banner[data-status="error"]')).toContainText("직접 입력"); },
        edit: () => h1(page, "직접 입력"),
        saved: async () => { await h1(page, "저장 완료"); await expect(page.getByTestId("saved-line")).toBeVisible(); },
        end: () => h1(page, "검토"),
        attach: () => h1(page, "자료 붙이기"),
        "to-detail": () => h1(page, "지출 상세"),
      };
      const go: Record<string, () => Promise<void>> = {
        "add-open:open": () => click(page, "+ 지출 추가"),
        "add-next:next": async () => {
          if (!(await page.getByAltText("올린 영수증 미리보기").count())) await click(page, "가상 영수증 사용");
          await expect(page.getByAltText("올린 영수증 미리보기")).toBeVisible();
          await click(page, "다음: 가릴 부분 확인");
        },
        "add-prev:prev": () => click(page, "이전"),
        "add-alt:no_receipt": () => click(page, "영수증이 없어요"),
        "add-run:run": () => click(page, "에이전트에게 맡기기"),
        "add-alt-run:run": async () => { await page.locator("#memo-alt").fill("강사 교통비 12,500원 계좌이체"); await click(page, "에이전트에게 맡기기"); },
        "add-alt-manual:manual": () => click(page, "직접 입력"),
        "add-ask:asked": () => g.release(askTurn),
        "add-answer:answer": async () => { await page.locator("#q-purpose").fill("워크숍 다과 구매"); await click(page, "답하고 계속"); },
        "add-ask-manual:manual": () => click(page, "직접 입력으로 전환"),
        "add-done:finished": () => g.release(doneTurn),
        "add-fail:errored": () => g.release(errorTurn),
        "add-retry:retry": () => click(page, "다시 시도"),
        "add-fail-manual:manual": () => click(page, "직접 입력으로 계속"),
        "add-fix:fix": () => click(page, "수정"),
        "add-back:back": () => click(page, "증빙 묶음으로 돌아가기"),
        "add-confirm:confirm": () => click(page, "내용 확정"),
        "add-confirm-manual:confirm": () => click(page, "내용 확정"),
        "add-more:more": () => click(page, "지출 하나 더 추가"),
        "add-leave:leave": () => click(page, "검토 목록 보기"),
        "add-attach:attach": () => click(page, "거래명세서 등 자료 붙이기"),
        "add-attached:attached": async () => {
          await page.locator("#att-file").setInputFiles({ name: "statement.png", mimeType: "image/png", buffer: readFileSync("public/demo-receipt.png") });
          await click(page, "이 지출에 붙이기");
          await expect(page.getByText("자료를 이 지출에 붙였습니다")).toBeVisible();
        },
        "add-attached:cancel": () => click(page, "그만두기"),
      };
      await walk("add-flow", s, at, go);
      // 화면이 보낸 요청 수는 "맡기기·답하기·다시 시도"를 누른 횟수와 같다. 그 밖에는 에이전트를 부르지 않는다.
      const calls = s.path.filter((x) => /:(run|answer|retry)$/.test(x)).length;
      expect(g.bodies).toHaveLength(calls);
    });
  }
});

/* ================= 여러 장 올리기의 사진 한 장 ================= */

test.describe("상태도: 여러 장 올리기의 사진 한 장 [bulk-item]", () => {
  const png = readFileSync("public/demo-receipt.png");
  const draft = (request: any) =>
    sseBody(started, act("update_record", "기록을 채웠습니다"), { type: "STATE_SNAPSHOT", snapshot: { ...request.state, record: { ...request.state.record, date: "2026-11-21", item: "준비물", amount: 3000, paymentMethod: "org_card" }, aiFields: ["date", "item", "amount", "paymentMethod"], summary: "준비물 구매.", checklist: [] } }, { type: "RUN_FINISHED", threadId: "t1", runId: "r1" });
  for (const s of UI_SCENARIOS["bulk-item"]) {
    test(`${s.id} ${s.title}`, async ({ page }) => {
      const g = await gate(page);
      await demo(page);
      await click(page, "영수증 여러 장 올리기");
      const item = page.getByTestId("bulk-list");
      const token = (label: string) => expect(item.getByText(label, { exact: true })).toBeVisible();
      const at: Record<string, () => Promise<void>> = {
        ready: () => token("대기"),
        running: () => token("정리 중"),
        done: async () => { await token("완료"); await expect(page.getByText("1장을 초안으로 정리했습니다.")).toBeVisible(); },
        error: async () => { await token("실패"); await expect(item).toContainText("다시 시도하거나 한 장씩 올려 주세요"); },
        removed: () => expect(item).toHaveCount(0),
        // 목록으로 돌아오면 초안 한 건이 생겨 있다. 확정은 사람이 한다.
        drafted: async () => { await expect(page.getByText("준비물", { exact: true })).toBeVisible(); await expect(page.getByRole("button", { name: "초안 1건 한꺼번에 확정" })).toBeVisible(); },
      };
      const go: Record<string, () => Promise<void>> = {
        "bulk-pick:pick": () => page.locator("#bulk-files").setInputFiles([{ name: "a.png", mimeType: "image/png", buffer: png }]),
        "bulk-run:run": () => click(page, "1장 에이전트에게 맡기기"),
        "bulk-retry:run": () => click(page, "1장 에이전트에게 맡기기"),
        "bulk-ok:finished": () => g.release(draft),
        "bulk-fail:errored": () => g.release(errorTurn),
        "bulk-remove:remove": () => click(page, "빼기"),
        "bulk-leave:leave": () => click(page, "지출 목록으로"),
      };
      await walk("bulk-item", s, at, go);
    });
  }

  test("bulk-item/X01 한 장이 실패해도 나머지는 끝까지 정리한다", async ({ page }) => {
    let n = 0;
    await page.route("**/api/agent/expense", async (route) => {
      const body = ++n === 2 ? errorTurn : draft(route.request().postDataJSON());
      await route.fulfill({ ...ndjson, body });
    });
    await demo(page);
    await click(page, "영수증 여러 장 올리기");
    await page.locator("#bulk-files").setInputFiles(["a.png", "b.png", "c.png"].map((name) => ({ name, mimeType: "image/png", buffer: png })));
    await click(page, "3장 에이전트에게 맡기기");
    const list = page.getByTestId("bulk-list");
    await expect(list.getByText("완료", { exact: true })).toHaveCount(2, { timeout: 30_000 });
    await expect(list.getByText("실패", { exact: true })).toHaveCount(1);
    // 실패한 한 장만 다시 맡길 수 있다.
    await expect(page.getByRole("button", { name: "1장 에이전트에게 맡기기" })).toBeEnabled();
  });
});

/* ================= 화면 이동 ================= */

test.describe("화면 이동 [navigation]", () => {
  /** 그 화면에 와 있는지 확인하는 방법. */
  const at = (page: Page): Record<string, () => Promise<void>> => ({
    landing: () => h1(page, "행사가 끝나면, 영수증만 올리세요"),
    entry: () => expect(page).toHaveURL(/\/app/),
    intro: () => expect(page.getByRole("heading", { name: "지출 한 건마다 증빙 묶음을 완성합니다" })).toBeVisible(),
    join: () => h1(page, "단체 공간 참여"),
    list: () => expect(page.getByRole("button", { name: /^\+ (첫 )?지출 추가$/ })).toBeVisible(),
    settings: () => h1(page, "설정"),
    detail: () => h1(page, "지출 상세"),
    report: () => h1(page, /결산보고서 초안/),
    bulk: () => h1(page, "영수증 여러 장 올리기"),
    add: () => h1(page, /^(지출 추가|직접 입력)$/),
    review: () => h1(page, "검토"),
    developers: () => h1(page, "개발자 안내"),
    guide: () => h1(page, "화면을 보고 그대로 따라 하세요"),
    shared: () => expect(page.getByRole("heading", { name: /결산보고서/ }).first()).toBeVisible(),
  });

  for (const s of NAV_SCENARIOS) {
    test(`${s.id} ${s.title}`, async ({ page, browser }) => {
      test.setTimeout(120_000);
      await page.route("**/api/agent/expense", (route) => route.fulfill({ ...ndjson, body: doneTurn }));
      await page.route("**/api/agent/close", (route) => route.fulfill({ ...ndjson, body: closeTurn }));
      let cur = page;
      let invite = "";
      /** 버튼 이름만으로는 뗄 수 없는 걸음. 나머지는 그림에 적힌 버튼을 그대로 누른다. */
      const special: Record<string, () => Promise<void>> = {
        "nav-open": async () => { await cur.goto("/"); await at(cur).landing(); await cur.getByRole("link", { name: "지금 써 보기" }).first().click(); },
        "nav-dev": async () => { await cur.goto("/"); await at(cur).landing(); await cur.getByRole("link", { name: "개발자 안내 보기" }).click(); },
        "nav-guide": async () => { await cur.goto("/"); await at(cur).landing(); await cur.getByRole("link", { name: "사용 안내 보기" }).click(); },
        "nav-first": async () => { if (!/\/app/.test(cur.url())) await cur.goto("/app"); },
        "nav-has": async () => { await cur.goto("/app"); },
        "nav-detail": () => cur.getByText("교통비", { exact: true }).click(),
        "nav-saved": async () => { await click(cur, "내용 확정"); await click(cur, "검토 목록 보기"); },
        "nav-share": async () => {
          await click(cur, "공유 링크 만들기");
          const link = await cur.locator("#share-link").inputValue();
          cur = await (await newDevice(browser)).newPage();
          await cur.goto(link);
        },
        "nav-space": async () => {
          const saved = cur.waitForResponse((r) => /\/api\/sync\/[^/]+$/.test(new URL(r.url()).pathname) && r.request().method() === "PUT" && r.status() === 200, { timeout: 60_000 });
          await click(cur, "단체 공간 만들기");
          await saved;
          invite = await cur.locator("#invite-link").inputValue();
          expect(invite).toMatch(/\/app#join=/);
        },
        "nav-invite": async () => { cur = await (await newDevice(browser)).newPage(); await cur.goto(invite); },
        "nav-join": async () => { await cur.locator("#j-name").fill("박대표"); await click(cur, "참여하기"); },
        "nav-agent": async () => {
          await click(cur, "가상 영수증 사용");
          await click(cur, "다음: 가릴 부분 확인");
          const called = cur.waitForRequest("**/api/agent/expense");
          await click(cur, "에이전트에게 맡기기");
          expect((await called).method()).toBe("POST");
        },
        "nav-close": async () => {
          const called = cur.waitForRequest("**/api/agent/close");
          await click(cur, "마감 점검 맡기기");
          expect((await called).method()).toBe("POST");
          await expect(cur.getByText("교통비 1건에 증빙 보완이 남았습니다")).toBeVisible();
        },
      };
      for (const step of s.path) {
        const x = navStep(step)!;
        await test.step(`${x.from} —${x.action}→ ${x.to}`, async () => {
          const here = at(cur);
          // 주소를 여는 걸음이 아니면 떠나는 화면에 있는지 먼저 본다.
          if (!special[step] && here[x.from]) await here[x.from]();
          if (special[step]) await special[step]();
          else if (x.id === "nav-settings-dev") await cur.getByRole("link", { name: x.action }).click();
          else await click(cur, x.action);
          const there = at(cur);
          if (there[x.to]) await there[x.to]();
        });
      }
    });
  }
});
async function newDevice(browser: Browser) {
  return browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ko-KR" });
}

/* ================= 구조도 화면 ================= */

test.describe("구조도 화면", () => {
  const nodes = (page: Page) => page.locator('[data-testid="diagram"] [data-node]');
  const edges = (page: Page) => page.locator('[data-testid="diagram"] [data-edge]');
  const tab = (page: Page, value: string) => page.locator(`[data-testid="system-map"] [data-tab-value="${value}"]`).click();

  test("개발자 안내: 잡플로우, 화면 이동, 객체별 상태도를 모델 그대로 그린다", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/developers");
    await expect(page.getByRole("heading", { name: "시스템 한눈에 보기" })).toBeVisible();
    const panel = page.getByTestId("diagram-panel");

    // Job Flow: 레인(오브젝트)과 도형, 순서표
    await expect(page.getByTestId("diagram")).toHaveAttribute("data-diagram", "job-flow");
    await expect(nodes(page)).toHaveCount(JOB_FLOW.nodes.length);
    await expect(edges(page)).toHaveCount(JOB_FLOW.edges.length);
    for (const lane of JOB_FLOW.lanes!) await expect(page.locator('[data-testid="diagram"] svg')).toContainText(lane);
    await expect(panel.getByRole("row")).toHaveCount(JOB_FLOW.nodes.length + 1);
    await expect(page.getByTestId("diagram-legend")).toContainText("Event");

    // Navigation
    await tab(page, "navigation");
    await expect(page.getByTestId("diagram")).toHaveAttribute("data-diagram", "navigation");
    await expect(nodes(page)).toHaveCount(NAVIGATION.nodes.length);
    await expect(edges(page)).toHaveCount(NAVIGATION.edges.length);
    await expect(panel.getByRole("row", { name: /지출 목록.*\+ 지출 추가.*지출 추가/ })).toBeVisible();
    await expect(page.getByTestId("diagram-legend")).toContainText("API");

    // State: 객체를 하나씩 골라 본다
    await tab(page, "state");
    for (const d of STATE_DIAGRAMS) {
      await page.locator("#state-object").click();
      await page.getByRole("option", { name: d.title, exact: true }).click();
      await expect(page.getByTestId("diagram")).toHaveAttribute("data-diagram", d.id);
      await expect(nodes(page)).toHaveCount(d.nodes.length);
      await expect(edges(page)).toHaveCount(d.edges.length);
      await expect(panel.getByRole("heading", { name: d.title, exact: true })).toBeVisible();
      await expect(panel.getByRole("row")).toHaveCount(transitionsOf(d).length + 1);
    }
    expect(errors).toEqual([]);
  });

  test("좁은 화면에서는 그림을 옆으로 밀어 보고, 페이지 자체는 옆으로 밀리지 않는다", async ({ page }) => {
    await page.goto("/developers");
    const canvas = page.getByTestId("diagram");
    await expect(canvas).toBeVisible();
    const size = await canvas.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(size.scroll).toBeGreaterThan(size.client);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("소개 페이지: 같은 구조도를 보여 주고 개발자 안내로 이어진다", async ({ page }) => {
    await page.goto("/");
    const section = page.locator("#system");
    await section.scrollIntoViewIfNeeded();
    await expect(section.getByRole("heading", { name: "세 장의 그림으로 전체를 봅니다" })).toBeVisible();
    await expect(section.locator("[data-node]")).toHaveCount(JOB_FLOW.nodes.length);
    await section.locator('[data-tab-value="state"]').click();
    await expect(section.getByTestId("diagram")).toHaveAttribute("data-diagram", STATE_DIAGRAMS[0].id);
    await section.getByRole("link", { name: "개발자 안내에서 이어 보기" }).click();
    await expect(page).toHaveURL(/\/developers#system$/);
    await expect(page.getByRole("heading", { name: "시스템 한눈에 보기" })).toBeVisible();
  });
});
