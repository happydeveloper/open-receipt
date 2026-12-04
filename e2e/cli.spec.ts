// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 시나리오: CLI(화면 없는 기기)와 브라우저가 같은 단체 공간을 함께 쓴다.
 *
 *  1. 총무가 CLI로 시작하고, 단체 공간을 만들고, 지출 2건을 적는다 (한 건은 가린 영수증 사진).
 *  2. 대표가 브라우저에서 초대 링크로 참여해 그 2건과 사진을 본다. 서명 경고가 없다.
 *  3. 대표가 브라우저에서 1건을 적고, 총무가 올린 1건을 승인한다.
 *  4. 총무의 CLI가 맞추면 3건과 승인이 보이고, 승인 서명이 규칙에 맞는다.
 *  5. 총무가 CLI로 후원자용 보기를 켠다. 후원자는 브라우저에서 보고서와 가린 사진만 본다.
 *  6. 등록자인 총무는 마감하지 못한다. 승인자인 감사가 CLI로 참여해 마감하면 브라우저에 마감 띠가 뜬다.
 *  7. 암호로 잠근 공간: 틀린 암호는 실패, 맞는 암호는 참여. 없는 공간의 링크는 공간을 만들지 않고 실패.
 *
 * 그리고 여러 장 올리기: 가짜 에이전트 서버를 상대로 가린 사본만 가는지, 두 장씩 맡기는지,
 * 쉬라고 하면 기다렸다 다시 하는지, 한 장의 실패가 나머지를 막지 않는지, 다시 실행하면 건너뛰는지 본다.
 *
 *   npm run test:cli
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { act, agentState, finished, sseBody, started } from "./mocks";

const mobile = { viewport: { width: 390, height: 844 }, locale: "ko-KR" };
const PROJECT = "자원봉사자 워크숍";
const homes: string[] = [];
const newHome = () => { const d = mkdtempSync(path.join(tmpdir(), "or-cli-e2e-")); homes.push(d); return d; };
test.afterAll(() => { for (const d of homes) rmSync(d, { recursive: true, force: true }); });

interface Ran { code: number; out: string; err: string; lines: any[]; last: any }
/** CLI를 실제 프로세스로 돌린다. --json 출력은 줄마다 읽어 둔다. */
function cli(home: string, server: string, ...args: string[]): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ["bin/open-receipt.mjs", ...args], { env: { ...process.env, OPEN_RECEIPT_HOME: home, OPEN_RECEIPT_SERVER: server } });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err += d; });
    p.on("error", reject);
    p.on("close", (code) => {
      const lines = out.split("\n").filter((l) => l.trim().startsWith("{")).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      resolve({ code: code ?? -1, out, err, lines, last: lines.at(-1) });
    });
  });
}
async function syncDevice(p: Page) {
  const status = p.getByTestId("sync-status");
  const before = Number(await status.getAttribute("data-sync-count"));
  await p.getByRole("button", { name: "동기화", exact: true }).click();
  await expect.poll(async () => Number(await status.getAttribute("data-sync-count")), { timeout: 90_000 }).toBeGreaterThan(before);
}
async function join(browser: Browser, invite: string, name: string, approver = false): Promise<Page> {
  const p = await (await browser.newContext(mobile)).newPage();
  await p.goto(invite);
  await p.locator("#j-name").fill(name);
  if (approver) await p.getByRole("radio", { name: "승인하는 사람" }).click();
  await p.getByRole("button", { name: "참여하기" }).click();
  await expect(p.getByText("교통비").first()).toBeVisible({ timeout: 60_000 });
  return p;
}

test("CLI와 브라우저가 같은 단체 공간을 함께 쓴다: 올리기, 승인, 후원자 공유, 마감", async ({ browser, baseURL }) => {
  test.setTimeout(300_000);
  const server = baseURL!;
  const home = newHome();
  const run = (...args: string[]) => cli(home, server, ...args);

  // 1. 총무: 시작 → 단체 공간 → 지출 2건
  expect((await run("init", "--org", "다온 나눔모임", "--name", "김총무", "--project", PROJECT)).code).toBe(0);
  const made = await run("group", "create", "--json");
  expect(made.code, made.err).toBe(0);
  const invite: string = made.last.invite;
  expect(invite).toMatch(/\/app#join=[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{40,}$/);
  const snack = await run("add", "--date", "2026-11-18", "--amount", "26400", "--item", "행사 다과", "--merchant", "○○마트", "--payment", "personal", "--payer", "김총무", "--reimbursement", "needed",
    "--receipt", "public/demo-receipt.png", "--mask", "0,0.78,1,0.12", "--confirm", "--json");
  expect(snack.code, snack.err).toBe(0);
  expect(snack.last.record).toMatchObject({ status: "pending_approval", evidence: { kind: "receipt", hasImage: true, original: true } });
  expect(snack.last.sync).toMatchObject({ synced: true });
  const fare = await run("add", "--date", "2026-11-19", "--amount", "12500", "--item", "교통비", "--payment", "transfer", "--no-receipt", "--alt-kind", "이체확인증", "--reason", "이체확인증을 은행에 요청함", "--confirm", "--json");
  expect(fare.last.record.status).toBe("pending_approval");

  // 2. 대표(브라우저, 승인자): 참여해 2건과 사진을 본다
  const park = await join(browser, invite, "박대표", true);
  await expect(park.locator("main")).toContainText("지출 2건이 들어왔습니다.");
  await park.getByText("행사 다과").first().click();
  await expect(park.getByRole("heading", { name: "지출 상세" })).toBeVisible();
  await expect(park.getByTestId("receipt").locator("img")).toBeVisible({ timeout: 30_000 });
  await expect(park.getByTestId("receipt").getByRole("radio", { name: "원본" })).toBeVisible(); // 구성원은 원본도 받는다
  await expect(park.locator("main")).toContainText("김총무");
  await expect(park.getByTestId("approval-audit")).toHaveCount(0);
  await park.getByRole("button", { name: "지출 목록으로" }).click();

  // 3. 대표: 1건을 적고, 총무가 올린 다과를 승인한다
  await park.getByRole("button", { name: "+ 지출 추가" }).click();
  await park.getByRole("button", { name: "영수증이 없어요" }).click();
  await park.locator("#alt-reason").fill("현장 현금 결제로 영수증 미발급");
  await park.getByRole("button", { name: "직접 입력", exact: true }).click();
  await park.locator("#f-date").fill("2026-11-20");
  await park.locator("#f-amount").fill("9000");
  await park.locator("#f-item").fill("현수막 끈");
  await park.locator("#f-pay").click();
  await park.getByRole("option", { name: "현금" }).click();
  await park.locator("#f-project").fill(PROJECT);
  await park.getByRole("button", { name: "내용 확정" }).click();
  await park.getByRole("button", { name: "검토 목록 보기" }).click();
  await park.getByRole("listitem").filter({ hasText: "행사 다과 26,400원" }).getByRole("button", { name: "승인", exact: true }).click();
  await expect(park.locator("main")).toContainText("행사 다과 26,400원을 승인했습니다.");
  await park.getByRole("button", { name: "지출 목록으로" }).click();
  await syncDevice(park);

  // 4. 총무의 CLI: 맞추면 3건과 승인이 보인다. 승인 서명이 규칙에 맞는다.
  const synced = await run("sync", "--json");
  expect(synced.code, synced.err).toBe(0);
  expect(synced.last.news).toMatchObject({ added: 1, approved: 1 });
  const listed = await run("list", "--json");
  const rows = listed.lines.filter((l) => l.id);
  expect(rows.map((r) => [r.item, r.status, r.submittedBy]).sort()).toEqual([["교통비", "pending_approval", "김총무"], ["행사 다과", "done", "김총무"], ["현수막 끈", "pending_approval", "박대표"]]);
  expect(listed.last).toMatchObject({ summary: true, count: 3, total: 47900 });
  const shown = await run("show", snack.last.record.id, "--json");
  expect(shown.last).toMatchObject({ approvedBy: "박대표", audit: { signed: true, approval: { ok: true, text: "승인 서명을 확인했습니다" } } });

  // 5. 후원자용 보기: CLI가 켜고, 후원자는 보고서와 가린 사진만 본다
  const sponsorOn = await run("sponsor", "on", "--json");
  expect(sponsorOn.code, sponsorOn.err).toBe(0);
  expect(sponsorOn.last.link).toMatch(/\/v#[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{40,}$/);
  const sponsor = await (await browser.newContext(mobile)).newPage();
  await sponsor.goto(sponsorOn.last.link);
  await expect(sponsor.getByRole("heading", { name: `${PROJECT} 결산보고서` })).toBeVisible({ timeout: 30_000 });
  await expect(sponsor.locator("#report-total")).toHaveText("47,900원");
  await expect(sponsor.getByTestId("receipt").locator("img")).toHaveCount(1, { timeout: 20_000 });
  await expect(sponsor.getByRole("radio", { name: "원본" })).toHaveCount(0);
  await expect(sponsor.locator("main")).not.toContainText("김총무");
  // 후원자가 받은 사진은 가린 사본이다: 가린 자리(아래쪽 띠)의 가운데가 검다
  const src = await sponsor.getByTestId("receipt").locator("img").getAttribute("src");
  const sent = await sharp(Buffer.from(src!.split(",")[1], "base64")).raw().toBuffer({ resolveWithObject: true });
  const at = (fx: number, fy: number) => sent.data[(Math.floor(sent.info.height * fy) * sent.info.width + Math.floor(sent.info.width * fx)) * sent.info.channels];
  expect(at(0.5, 0.84)).toBeLessThan(20);
  expect(at(0.02, 0.84)).toBeLessThan(20);

  // 6. 마감: 등록자인 총무는 못 한다. 승인자인 감사가 CLI로 참여해 마감한다.
  const denied = await run("close", "--project", PROJECT, "--force", "--json");
  expect(denied.code).toBe(4);
  expect(denied.last).toMatchObject({ ok: false, reason: "마감은 승인자가 합니다" });
  const audit = (...args: string[]) => cli(home, server, "--space", "감사", ...args);
  const joined = await audit("group", "join", invite, "--name", "최감사", "--role", "approver", "--json");
  expect(joined.code, joined.err).toBe(0);
  expect(joined.last).toMatchObject({ ok: true, org: "다온 나눔모임", records: 3 });
  const unfinished = await audit("close", "--project", PROJECT, "--json");
  expect(unfinished.code).toBe(4);
  expect(unfinished.last).toMatchObject({ ok: false, reason: "unfinished", unfinished: 2 });
  const closed = await audit("close", "--project", PROJECT, "--force", "--json");
  expect(closed.code, closed.err).toBe(0);
  expect(closed.last).toMatchObject({ ok: true, closed: true });
  await syncDevice(park);
  await expect(park.locator("main")).toContainText("마감된 사업입니다");
  // 마감은 총무의 CLI에도 전해져, 더 올리지 못한다
  await run("sync");
  const late = await run("add", "--date", "2026-11-21", "--amount", "1000", "--item", "뒤늦은 지출", "--payment", "cash", "--no-receipt", "--reason", "늦음", "--json");
  expect(late.code).toBe(4);
  expect((await run("list", "--json")).last.count).toBe(3);
  // 결산보고서와 지문은 두 CLI 기기에서 같다
  const r1 = await run("report", "--json");
  const r2 = await audit("report", "--json");
  expect(r1.last.report.total).toBe(47900);
  expect(r1.last.proof.fingerprint).toBe(r2.last.proof.fingerprint);
});

test("암호로 잠근 단체 공간과 없는 공간: 틀린 암호는 실패하고, 없는 공간은 만들지 않는다", async ({ baseURL, request }) => {
  test.setTimeout(120_000);
  const server = baseURL!;
  const home = newHome();
  expect((await cli(home, server, "init", "--org", "잠금 모임", "--name", "김총무", "--project", PROJECT)).code).toBe(0);
  const short = await cli(home, server, "group", "create", "--password", "123");
  expect(short.code).toBe(2);
  const made = await cli(home, server, "group", "create", "--password", "가을소풍2026", "--json");
  expect(made.code, made.err).toBe(0);
  expect(made.last.locked).toBe(true);
  expect(made.last.invite).toMatch(/#join=p\./);
  const other = newHome();
  const noPass = await cli(other, server, "group", "join", made.last.invite, "--name", "이회원");
  expect(noPass.code).toBe(2);
  const wrong = await cli(other, server, "group", "join", made.last.invite, "--name", "이회원", "--password", "틀린암호123", "--json");
  expect(wrong.code).toBe(1);
  expect(wrong.last).toMatchObject({ ok: false, reason: "wrong-password" });
  expect((await cli(other, server, "group", "status", "--json")).code).toBe(2); // 참여하지 못했으므로 시작도 안 된 기기다
  const right = await cli(other, server, "group", "join", made.last.invite, "--name", "이회원", "--password", "가을소풍2026", "--json");
  expect(right.code, right.err).toBe(0);
  expect(right.last).toMatchObject({ ok: true, org: "잠금 모임" });

  // 없는 공간의 링크: 실패하고, 서버에 그 공간이 생기지 않는다
  const ghostId = "Gh0st" + Math.random().toString(36).slice(2, 12).padEnd(10, "x") + "AbCdEfGhI";
  const ghost = `${server}/app#join=${ghostId}.${"k".repeat(43)}`;
  const third = newHome();
  const none = await cli(third, server, "group", "join", ghost, "--name", "이회원", "--json");
  expect(none.code).toBe(1);
  expect(none.last).toMatchObject({ ok: false, reason: "no-space" });
  expect((await request.get(`/api/sync/${ghostId}`)).status()).toBe(404);
});

/* ---------- 여러 장 올리기 ---------- */
const body = (req: IncomingMessage) => new Promise<string>((res) => { let s = ""; req.on("data", (d) => { s += d; }); req.on("end", () => res(s)); });

test("여러 장 올리기: 가린 사본만 보내고, 두 장씩 맡기고, 쉬라고 하면 기다리고, 실패한 장만 다시 한다", async () => {
  test.setTimeout(180_000);
  // 가짜 에이전트 서버. 폭이 333px인 사진은 broken이 켜져 있는 동안 실패시킨다. 첫 요청은 "1초 쉬어라"로 돌려보낸다.
  const seen: { text: string; width: number; red: number }[] = [];
  let calls = 0, inFlight = 0, maxInFlight = 0, broken = true, busy = 0, amount = 0;
  const fake = createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/api/agent/expense") { res.writeHead(404).end("{}"); return; }
    const input = JSON.parse(await body(req));
    calls++;
    if (busy) { res.writeHead(429, { "Content-Type": "application/json", "Retry-After": String(busy) }).end(JSON.stringify({ error: "요청이 많습니다" })); return; }
    if (calls === 1) { res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "1" }).end(JSON.stringify({ error: "요청이 많습니다" })); return; }
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      const content = input.messages.at(-1).content;
      const img = await sharp(Buffer.from(content[1].source.value, "base64")).raw().toBuffer({ resolveWithObject: true });
      // 가릴 자리(아래 20%)의 가운데 픽셀이 빨간지 본다. 원본은 거기가 빨갛다.
      const i = (Math.floor(img.info.height * 0.9) * img.info.width + Math.floor(img.info.width / 2)) * img.info.channels;
      seen.push({ text: content[0].text, width: img.info.width, red: img.data[i] });
      await new Promise((r) => setTimeout(r, 700));
      if (img.info.width === 333 && broken) { res.writeHead(500, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "고장" })); return; }
      amount += 1000;
      const record = { ...input.state.record, date: "2026-11-18", amount, merchant: "○○마트", item: `준비물 ${amount / 1000}`, paymentMethod: "org_card" };
      res.writeHead(200, { "Content-Type": "text/event-stream" }).end(sseBody(
        started,
        act("update_record", "기록을 채웠습니다", "일자, 금액, 가맹점, 항목, 결제 방식"),
        act("finish", "정리를 마쳤습니다"),
        { type: "STATE_SNAPSHOT", snapshot: { ...agentState, record, aiFields: ["date", "amount", "merchant", "item", "paymentMethod"], summary: "워크숍 준비물 구입.", docType: "카드영수증" } },
        finished({ result: { status: "done" } }),
      ));
    } finally { inFlight--; }
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  const server = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  try {
    const home = newHome();
    const dir = newHome();
    // 흰 바탕에 아래 20%가 빨간 사진. 그 띠가 "가려야 할 개인정보"다.
    const photo = async (name: string, w: number, h: number) => {
      const stripe = await sharp({ create: { width: w, height: Math.round(h * 0.2), channels: 3, background: "#ff0000" } }).png().toBuffer();
      await sharp({ create: { width: w, height: h, channels: 3, background: "#ffffff" } }).composite([{ input: stripe, left: 0, top: h - Math.round(h * 0.2) }]).png().toFile(path.join(dir, name));
    };
    await photo("1.png", 400, 600); await photo("2.png", 500, 700); await photo("3.png", 333, 500); await photo("10.png", 2400, 3200);
    writeFileSync(path.join(dir, "메모.txt"), "사진 아님");
    writeFileSync(path.join(dir, "서류.pdf"), "%PDF-1.4");
    // 3.png는 옆에 둔 파일로만 가린다 (공통 --mask는 쓰지 않는 실행에서 확인)
    const run = (...args: string[]) => cli(home, server, ...args);
    expect((await run("init", "--org", "다온 나눔모임", "--name", "김총무", "--project", PROJECT)).code).toBe(0);

    // 무엇을 올릴지만 본다
    const dry = await run("upload", dir, "--dry-run", "--json");
    expect(dry.last).toMatchObject({ dryRun: true, pending: 4, unsupported: 2 });
    expect(dry.err).toContain("가림 상자 없이 올리는 사진이 4장");
    expect(calls).toBe(0);

    // 첫 실행: 2장씩, 한 번은 쉬었다가, 3.png는 실패
    const first = await run("upload", dir, "--mask", "0,0.8,1,0.2", "--memo", "총무 연락처 010-1234-5678, 11월 워크숍 준비물", "--json");
    expect(first.code, first.err).toBe(1);
    expect(first.last).toMatchObject({ summary: true, uploaded: 3, failed: 1, unsupported: 2, skipped: 0, pending: 0, total: 6000 });
    const byFile = (r: Ran, name: string) => r.lines.find((l) => l.file && path.basename(l.file) === name);
    expect(byFile(first, "3.png")).toMatchObject({ result: "failed" });
    expect(byFile(first, "서류.pdf").reason).toContain("PDF는 아직");
    expect(byFile(first, "1.png")).toMatchObject({ result: "uploaded", status: "draft", masks: 1 });
    expect(first.lines.filter((l) => l.result === "uploaded").some((l) => l.attempts === 2)).toBe(true); // 쉬었다 다시 한 장
    expect(maxInFlight).toBe(2);
    // 에이전트가 받은 것: 가린 사본(빨간 띠가 검게 덮임), 1600px 이하, 전화번호가 가려진 메모
    expect(seen.length).toBeGreaterThanOrEqual(4);
    for (const s of seen) { expect(s.red).toBeLessThan(40); expect(s.width).toBeLessThanOrEqual(1600); expect(s.text).toContain("[전화번호 가림]"); expect(s.text).not.toContain("1234"); }
    expect(seen.some((s) => s.width === 1200)).toBe(true); // 2400×3200 → 1200×1600
    // 초안으로 저장됐다. 확정은 사람이 한다. 원본은 올린 3장만 이 기기에 있다 (실패한 장의 원본은 지웠다).
    const listed = await run("list", "--json");
    expect(listed.lines.filter((l) => l.id).map((l) => [l.status, l.confirmed, l.project, l.evidence.docType])).toEqual(Array(3).fill(["draft", false, PROJECT, "카드영수증"]));
    expect(readdirSync(path.join(home, "default", "originals")).length).toBe(3);

    // 서버가 오래 쉬라고 하면 남은 사진은 건드리지 않고 멈춘다 (종료 코드 3). 다시 실행하면 이어 간다.
    busy = 600;
    const halted = await run("upload", dir, "--mask", "0,0.8,1,0.2", "--max-wait", "5", "--json");
    expect(halted.code).toBe(3);
    expect(halted.last).toMatchObject({ uploaded: 0, skipped: 3, pending: 1 });
    expect(halted.last.halted).toContain("600초");
    busy = 0;

    // 다시 실행: 올린 3장은 건너뛰고, 고쳐진 3.png만 올린다. 이번에는 옆에 둔 가림 파일로 가린다.
    broken = false;
    writeFileSync(path.join(dir, "3.png.mask.json"), JSON.stringify([{ x: 0, y: 0.8, w: 1, h: 0.2 }]));
    const before = seen.length;
    const second = await run("upload", dir, "--json");
    expect(second.last).toMatchObject({ uploaded: 1, skipped: 3, failed: 0, unsupported: 2 });
    expect(second.code).toBe(1); // 올릴 수 없는 파일이 폴더에 남아 있다
    expect(seen.length).toBe(before + 1);
    expect(seen.at(-1)).toMatchObject({ width: 333 });
    expect(seen.at(-1)!.red).toBeLessThan(40);
    expect(byFile(second, "1.png")).toMatchObject({ result: "skipped" });

    // 한꺼번에 확정 → 승인 대기. 혼자 쓰는 기기라 승인까지 한다.
    const confirmed = await run("confirm", "--all-drafts", "--json");
    expect(confirmed.last).toMatchObject({ done: 4, failed: 0 });
    const approved = await run("approve", "--all-pending", "--json");
    expect(approved.last).toMatchObject({ done: 4 });
    const report = await run("report", "--csv", path.join(dir, "out.csv"), "--json");
    expect(report.last.report).toMatchObject({ count: 4, total: 10000, approvedTotal: 10000 });
    expect(existsSync(path.join(dir, "out.csv"))).toBe(true);
    // 공유 링크와 지출 추가 링크
    const shareLink = await run("share", "report", "--json");
    expect(shareLink.last.link).toContain(`${server}/r#`);
    const addLinkOut = await run("share", "add-link", "--date", "2026-11-18", "--amount", "26400", "--item", "행사 다과", "--payment", "personal", "--payer", "이회원", "--json");
    expect(addLinkOut.last.link).toContain(`${server}/app#add?date=2026-11-18&amount=26400`);
    // 백업은 웹 앱이 읽는 형식이다
    const backupFile = path.join(dir, "backup.json");
    expect((await run("backup", "export", backupFile, "--json")).last).toMatchObject({ records: 4, originals: 4 });
  } finally {
    await new Promise((r) => fake.close(r));
  }
});
