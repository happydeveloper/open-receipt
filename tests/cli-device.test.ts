// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * CLI의 화면 없는 기기: 기록을 바꾸는 한 길(마감 잠금 → 이력 → 시각 → 서명 → 저장), 동기화, 사진 가리기.
 * 서버 자리는 메모리 저장소가 맡는다 (lib/sync-store.ts의 처리 함수를 그대로 부른다).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { Device } from "@/cli/device";
import { makeMaskedImage } from "@/cli/image";
import { openStore } from "@/cli/store";
import { closeProject } from "@/lib/closing";
import { MAX_PHOTO_CHARS } from "@/lib/photos";
import { EMPTY_SETTINGS } from "@/lib/settings";
import { approvalBlock, approveExpense, confirmExpense, newExpense } from "@/lib/status";
import { LOCAL_IMAGE, STORAGE_KEY } from "@/lib/storage";
import { NoSpaceError, type SyncApi } from "@/lib/sync-client";
import { newWorkspace } from "@/lib/sync-crypto";
import { clearViewImages, delImage, getDoc, getImage, getView, MemoryStore, purgeRecordImages, putDoc, putImage, putView, type SyncStore } from "@/lib/sync-store";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function api(store: SyncStore): SyncApi {
  const out = async (r: Response) => ({ status: r.status, body: await r.json() });
  return {
    getDoc: async (id, since) => out(await getDoc(store, id, since)),
    putDoc: async (id, token, body) => out(await putDoc(store, id, token, body)),
    getImage: async (id, eid, kind) => out(await getImage(store, id, eid, kind)),
    putImage: async (id, eid, token, body, kind) => out(await putImage(store, id, eid, token, body, kind)),
    delImage: async (id, eid, token, kind) => out(await delImage(store, id, eid, token, kind)),
    purgeRecord: async (id, eid, token) => out(await purgeRecordImages(store, id, eid, token)),
    getView: async (id) => out(await getView(store, id)),
    clearView: async (id, token) => out(await clearViewImages(store, id, token)),
    putView: async (id, token, body) => out(await putView(store, id, token, body)),
  };
}
const PROJECT = "자원봉사자 워크숍";
async function device(server: SyncStore, name: string, role: "submitter" | "approver" = "submitter") {
  const home = mkdtempSync(path.join(tmpdir(), "or-dev-"));
  dirs.push(home);
  const dev = await new Device(openStore(home, "default"), "https://example.test", api(server)).load();
  dev.keep({ ...EMPTY_SETTINGS, org: "다온 나눔모임", submitter: name, role, projects: [PROJECT], onboarded: true });
  return { dev, home };
}
const PHOTO = "data:image/jpeg;base64," + "R".repeat(600);
const receipt = (over: object = {}) => newExpense({ date: "2026-11-18", amount: 26400, item: "행사 다과", project: PROJECT, paymentMethod: "org_card", evidence: { kind: "receipt", image: PHOTO, original: true }, submittedBy: "김총무", ...over });

describe("기록을 바꾸는 한 길", () => {
  it("바꾼 기록에 시각을 찍고, 이 기기의 원장에 서명한 줄을 덧붙이고, 사진은 보관함에 따로 둔다", async () => {
    const { dev, home } = await device(new MemoryStore(), "김총무");
    const e = receipt();
    const res = await dev.persist([e]);
    expect(res).toEqual({ blocked: 0, projects: [], saved: true });
    expect(dev.list[0].updatedAt).toBeTruthy();
    expect(dev.led.me).not.toBeNull();
    expect(dev.led.ledger[dev.led.me!.key].entries.map((x) => x.type)).toEqual(["record"]);
    expect((await dev.audit(dev.list[0])).signed).toBe(true);
    // 글 저장소에는 표시만 남고, 사진은 masked 폴더에 있다
    expect(JSON.parse(dev.store.kv.getItem(STORAGE_KEY)!)[0].evidence.image).toBe(LOCAL_IMAGE);
    expect(await dev.store.masked.get(e.id)).toBe(PHOTO);
    // 확정하고 승인하면 줄이 하나씩 는다 (혼자 쓰는 기기는 등록과 승인을 함께 한다)
    await dev.persist(dev.list.map((x) => confirmExpense(x, dev.SUBMITTER)));
    expect(approvalBlock(dev.list[0], dev.ME, dev.POLICY)).toBeNull();
    await dev.persist(dev.list.map((x) => approveExpense(x, dev.APPROVER, dev.stampNow())));
    expect(dev.led.ledger[dev.led.me!.key].entries.map((x) => x.type)).toEqual(["record", "record", "approve"]);
    dev.store.release();
    // 다시 열면 기록과 사진, 열쇠가 그대로다
    const again = await new Device(openStore(home, "default"), "https://example.test").load();
    expect(again.list[0].evidence.image).toBe(PHOTO);
    expect(again.list[0].status).toBe("done");
    expect(again.led.me!.key).toBe(dev.led.me!.key);
    again.store.release();
  });
  it("마감된 사업에는 올리지도 고치지도 지우지도 못한다. 막힌 건수를 돌려준다", async () => {
    const { dev } = await device(new MemoryStore(), "김총무");
    await dev.persist([receipt()]);
    dev.keep({ ...dev.settings, closed: closeProject(dev.settings.closed, PROJECT, "김총무") });
    expect(dev.lockOf(PROJECT)).toContain("마감");
    const lines = dev.led.ledger[dev.led.me!.key].entries.length;
    expect((await dev.persist([...dev.list, receipt({ item: "뒤늦은 지출" })])).blocked).toBe(1);
    expect((await dev.persist(dev.list.map((x) => ({ ...x, amount: 1 })))).blocked).toBe(1);
    expect((await dev.persist([])).blocked).toBe(1);
    expect(dev.list.map((x) => [x.item, x.amount])).toEqual([["행사 다과", 26400]]);
    expect(dev.led.ledger[dev.led.me!.key].entries.length).toBe(lines);
    dev.store.release();
  });
});

describe("단체 공간", () => {
  it("한 기기가 올린 기록과 사진을 다른 기기가 받고, 승인이 돌아오며, 승인 서명이 규칙에 맞는다", async () => {
    const server = new MemoryStore();
    const { dev: a } = await device(server, "김총무");
    const { dev: b } = await device(server, "박대표", "approver");
    const ws = newWorkspace();
    await a.persist([confirmExpense(receipt(), "김총무")]);
    await a.store.originals.put(a.list[0].id, "data:image/jpeg;base64," + "O".repeat(700));
    a.link(ws, true);
    await a.sync();
    b.link(ws);
    const got = (await b.sync({ mustExist: true }))!;
    expect(got.news.added).toBe(1);
    expect(b.settings.org).toBe("다온 나눔모임");
    expect(b.list[0].evidence.image).toBe(PHOTO);
    expect(await b.store.originals.get(b.list[0].id)).toContain("OOOO");
    // 승인자 기기가 승인한다. 등록자 기기는 승인하지 못한다.
    expect(approvalBlock(a.list[0], a.ME, a.POLICY)).toBe("승인자가 승인합니다");
    expect(approvalBlock(b.list[0], b.ME, b.POLICY)).toBeNull();
    await b.persist(b.list.map((x) => approveExpense(x, b.APPROVER, b.stampNow())));
    await b.sync();
    const back = (await a.sync())!;
    expect(back.news.approved).toBe(1);
    expect(a.list[0].status).toBe("done");
    expect((await a.audit(a.list[0])).approval).toMatchObject({ ok: true, text: "승인 서명을 확인했습니다" });
    a.store.release(); b.store.release();
  });
  it("지운 기록은 다른 기기에서 되살아나지 않는다", async () => {
    const server = new MemoryStore();
    const { dev: a } = await device(server, "김총무");
    const { dev: b } = await device(server, "이회원");
    const ws = newWorkspace();
    await a.persist([receipt(), receipt({ item: "지울 것", amount: 5000 })]);
    a.link(ws, true); await a.sync();
    b.link(ws); await b.sync({ mustExist: true });
    const gone = b.list.find((x) => x.item === "지울 것")!;
    b.bury([gone.id]);
    await b.persist(b.list.filter((x) => x.id !== gone.id));
    await b.sync();
    await a.sync();
    expect(a.list.map((x) => x.item)).toEqual(["행사 다과"]);
    await a.sync(); await b.sync();
    expect(b.list.map((x) => x.item)).toEqual(["행사 다과"]);
    a.store.release(); b.store.release();
  });
  it("초대 링크로 참여한 기기는 없는 공간을 새로 만들지 않는다", async () => {
    const server = new MemoryStore();
    const { dev } = await device(server, "이회원");
    const ws = newWorkspace();
    dev.link(ws);
    await expect(dev.sync({ mustExist: true })).rejects.toBeInstanceOf(NoSpaceError);
    expect((await api(server).getDoc(ws.id)).status).toBe(404);
    dev.store.release();
  });
  it("마감은 함께 쓰는 설정으로 다른 기기에 전해져, 그 기기에서도 올리지 못한다", async () => {
    const server = new MemoryStore();
    const { dev: a } = await device(server, "박대표", "approver");
    const { dev: b } = await device(server, "이회원");
    const ws = newWorkspace();
    await a.persist([receipt()]);
    a.link(ws, true); await a.sync();
    b.link(ws); await b.sync({ mustExist: true });
    a.keep({ ...a.settings, closed: closeProject(a.settings.closed, PROJECT, a.APPROVER, a.stampNow()) });
    await a.sync();
    await b.sync();
    expect(b.lockOf(PROJECT)).toContain("마감");
    expect((await b.persist([...b.list, receipt({ item: "뒤늦은 지출" })])).blocked).toBe(1);
    a.store.release(); b.store.release();
  });
});

describe("사진 줄이기와 가리기", () => {
  it("긴 변을 1600px 이하로 줄이고, 가림 상자 안은 검게, 밖은 그대로 둔다", async () => {
    const src = await sharp({ create: { width: 3200, height: 1600, channels: 3, background: "#ffffff" } }).png().toBuffer();
    const masked = await makeMaskedImage(src, [{ x: 0, y: 0.8, w: 1, h: 0.1 }]);
    expect(masked.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(masked.length).toBeLessThanOrEqual(MAX_PHOTO_CHARS);
    const { data, info } = await sharp(Buffer.from(masked.split(",")[1], "base64")).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([1600, 800]);
    const px = (x: number, y: number) => data[(y * info.width + x) * info.channels];
    expect(px(800, 680)).toBeLessThan(20);    // 상자 안 (y 640~720)
    expect(px(10, 642)).toBeLessThan(20);
    expect(px(800, 600)).toBeGreaterThan(235); // 상자 위
    expect(px(800, 760)).toBeGreaterThan(235); // 상자 아래
    // 상자가 없으면 줄이기만 한다 (원본 보관용)
    const plain = await makeMaskedImage(src, []);
    const p = await sharp(Buffer.from(plain.split(",")[1], "base64")).raw().toBuffer({ resolveWithObject: true });
    expect(p.data[(680 * p.info.width + 800) * p.info.channels]).toBeGreaterThan(235);
  });
  it("무늬가 복잡해 서버 한도를 넘는 사진은 넘지 않을 때까지 더 줄인다", async () => {
    const noise = Buffer.alloc(2400 * 2400 * 3);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
    const src = await sharp(noise, { raw: { width: 2400, height: 2400, channels: 3 } }).png().toBuffer();
    const out = await makeMaskedImage(src, [{ x: 0, y: 0, w: 0.5, h: 0.5 }]);
    expect(out.length).toBeLessThanOrEqual(MAX_PHOTO_CHARS);
    const { data, info } = await sharp(Buffer.from(out.split(",")[1], "base64")).raw().toBuffer({ resolveWithObject: true });
    // 더 줄인 뒤에도 가린 자리는 검다
    expect(data[(Math.floor(info.height * 0.25) * info.width + Math.floor(info.width * 0.25)) * info.channels]).toBeLessThan(30);
  });
  it("사진이 아닌 파일은 열지 못했다고 알린다", async () => {
    await expect(makeMaskedImage(Buffer.from("사진 아님"), [])).rejects.toThrow(/이미지를 열지 못했습니다/);
  });
});
