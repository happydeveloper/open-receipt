// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * CLI의 기기 저장소: 파일 글 저장소, 사진 보관함, 잠금, 인자 해석, 가림 좌표, 올린 사진 색인, 지출 추가 링크.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseArgs, UsageError } from "@/cli/args";
import { readDate, readPayment, readReimbursement, readStatus } from "@/cli/commands/records";
import { addLink, prefillOf } from "@/cli/commands/share";
import { alreadyUploaded, expandPaths, fileHash, loadUploads, saveUploads } from "@/cli/commands/upload";
import { boxRects, parseBox, sidecarBoxes } from "@/cli/image";
import { fileBag, FileKV, openStore, StoreBusyError } from "@/cli/store";
import { parsePrefill } from "@/lib/prefill";

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(path.join(tmpdir(), "or-cli-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe("파일 글 저장소", () => {
  it("쓴 값은 파일에 남고, 다시 열면 그대로 읽힌다. 파일은 주인만 읽는다", () => {
    const file = path.join(tmp(), "kv.json");
    const kv = new FileKV(file);
    expect(kv.getItem("a")).toBeNull();
    kv.setItem("a", "하나"); kv.setItem("b", "둘"); kv.removeItem("b");
    const again = new FileKV(file);
    expect(again.getItem("a")).toBe("하나");
    expect(again.getItem("b")).toBeNull();
    expect(statSync(file).mode & 0o777).toBe(0o600);
    // 임시 파일이 남지 않는다 (이름을 바꿔 한 번에 갈아 끼운다).
    expect(readFileSync(file, "utf8")).toBe(JSON.stringify({ a: "하나" }));
  });
  it("깨진 파일은 조용히 비우지 않고 알린다", () => {
    const file = path.join(tmp(), "kv.json");
    writeFileSync(file, "{깨짐");
    expect(() => new FileKV(file)).toThrow(/읽지 못했습니다/);
  });
});

describe("사진 보관함", () => {
  it("넣고, 꺼내고, 지운다. 이름에 길을 벗어나는 글자가 있어도 폴더 안에 머문다", async () => {
    const dir = path.join(tmp(), "masked");
    const bag = fileBag(dir);
    await bag.put("e_1-x-ab12", "data:image/jpeg;base64,AAAA");
    await bag.put("../밖", "나가면 안 됨");
    expect(await bag.get("e_1-x-ab12")).toBe("data:image/jpeg;base64,AAAA");
    expect(await bag.get("../밖")).toBe("나가면 안 됨");
    expect(await bag.get("없음")).toBeNull();
    await bag.del("e_1-x-ab12");
    expect(await bag.get("e_1-x-ab12")).toBeNull();
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });
});

describe("공간 잠금", () => {
  it("같은 공간을 두 번 열 수 없고, 풀면 다시 열린다. 죽은 프로세스의 잠금은 치운다", () => {
    const home = tmp();
    const a = openStore(home, "default");
    expect(() => openStore(home, "default")).toThrow(StoreBusyError);
    const other = openStore(home, "동아리");
    other.release();
    a.release();
    openStore(home, "default").release();
    // 이미 없는 프로세스가 남긴 잠금
    mkdirSync(path.join(home, "stale"), { recursive: true });
    writeFileSync(path.join(home, "stale", "lock"), "999999999");
    openStore(home, "stale").release();
  });
  it("폴더 이름이 될 수 없는 공간 이름은 받지 않는다", () => {
    expect(() => openStore(tmp(), "../etc")).toThrow(/공간 이름/);
    expect(() => openStore(tmp(), "")).toThrow(/공간 이름/);
  });
});

describe("인자 해석", () => {
  it("값 옵션, 켜고 끄는 옵션, 여러 번 쓰는 옵션, 자리 인자를 가른다", () => {
    const a = parseArgs(["--space", "b", "upload", "a.jpg", "--mask=0,0,1,0.1", "--mask", "0,0.9,1,0.1", "--json", "--", "--이상한이름.jpg"], { multi: ["mask"] });
    expect(a._).toEqual(["upload", "a.jpg", "--이상한이름.jpg"]);
    expect(a.value.space).toBe("b");
    expect(a.multi.mask).toEqual(["0,0,1,0.1", "0,0.9,1,0.1"]);
    expect(a.bool.json).toBe(true);
  });
  it("모르는 옵션과 값이 빠진 옵션은 사용법 오류다 (오타가 조용히 무시되지 않는다)", () => {
    expect(() => parseArgs(["list", "--projet", "x"], { value: ["project"] })).toThrow(UsageError);
    expect(() => parseArgs(["list", "--project"], { value: ["project"] })).toThrow(/값이 필요/);
    expect(() => parseArgs(["list", "--json=1"])).toThrow(/값을 받지 않습니다/);
  });
  it("날짜, 결제 방식, 환급, 상태는 앱이 알아듣는 말을 그대로 받는다", () => {
    expect(readDate("2026.11.18")).toBe("2026-11-18");
    expect(() => readDate("2026-02-30")).toThrow(UsageError);
    expect(readPayment("개인카드")).toBe("personal");
    expect(readPayment("org-card")).toBe("org_card");
    expect(() => readPayment("비트코인")).toThrow(UsageError);
    expect(readReimbursement("필요")).toBe("needed");
    expect(readStatus("승인 대기")).toBe("pending_approval");
    expect(readStatus("done")).toBe("done");
  });
});

describe("가림 상자", () => {
  it("x,y,w,h 비율을 읽고, 사진 밖으로 나가는 값은 받지 않는다", () => {
    expect(parseBox("0,0.8,1,0.1")).toEqual({ x: 0, y: 0.8, w: 1, h: 0.1 });
    expect(parseBox("0.5,0.5,0.6,0.1")).toBeNull();
    expect(parseBox("0,0,0,0.1")).toBeNull();
    expect(parseBox("a,b,c,d")).toBeNull();
    expect(parseBox("0,0,1")).toBeNull();
  });
  it("픽셀 사각형은 브라우저와 같이 시작은 내리고 크기는 올린다 (덜 가리는 쪽으로 틀리지 않는다)", () => {
    expect(boxRects([{ x: 0.101, y: 0.799, w: 0.5, h: 0.1 }], 1000, 500)).toEqual([{ left: 101, top: 399, width: 500, height: 50 }]);
    // 오른쪽 아래 끝에 닿는 상자는 사진 안에서 끝난다
    expect(boxRects([{ x: 0.9, y: 0.9, w: 0.1, h: 0.1 }], 333, 777)).toEqual([{ left: 299, top: 699, width: 34, height: 78 }]);
  });
  it("사진 옆의 .mask.json을 읽는다. 형식이 틀리면 그 사진만 실패로 돌린다", () => {
    const d = tmp();
    const photo = path.join(d, "a.jpg");
    expect(sidecarBoxes(photo)).toEqual([]);
    writeFileSync(`${photo}.mask.json`, JSON.stringify([{ x: 0, y: 0.8, w: 1, h: 0.1 }, [0, 0, 0.5, 0.05]]));
    expect(sidecarBoxes(photo)).toEqual([{ x: 0, y: 0.8, w: 1, h: 0.1 }, { x: 0, y: 0, w: 0.5, h: 0.05 }]);
    writeFileSync(`${photo}.mask.json`, JSON.stringify([{ x: 0, y: 0.95, w: 1, h: 0.1 }]));
    expect(() => sidecarBoxes(photo)).toThrow(/쓸 수 없는 가림 상자/);
  });
});

describe("여러 장 올리기의 준비", () => {
  it("폴더는 바로 아래 파일만 편다. 숨김 파일과 가림 설명 파일은 빼고, 이름의 숫자 순서를 지킨다", () => {
    const d = tmp();
    mkdirSync(path.join(d, "안쪽"));
    for (const n of ["10.jpg", "2.jpg", ".DS_Store", "2.jpg.mask.json", "안쪽/3.jpg"]) writeFileSync(path.join(d, n), "x");
    expect(expandPaths([d]).map((f) => path.relative(d, f))).toEqual(["2.jpg", "10.jpg"]);
    expect(expandPaths([d], true).map((f) => path.relative(d, f))).toEqual(["2.jpg", "10.jpg", path.join("안쪽", "3.jpg")]);
    expect(() => expandPaths([path.join(d, "없음.jpg")])).toThrow(UsageError);
  });
  it("이미 올린 사진은 내용 지문으로 알아본다. 그 기록을 지웠으면 다시 올릴 수 있다", () => {
    const kv = new FileKV(path.join(tmp(), "kv.json"));
    const hash = fileHash(Buffer.from("영수증 사진"));
    const index = loadUploads(kv);
    index[hash] = { id: "e_1", file: "a.jpg", at: "2026-12-01T00:00:00.000Z" };
    saveUploads(kv, index);
    const again = loadUploads(kv);
    expect(alreadyUploaded(again, hash, [{ id: "e_1" }])?.id).toBe("e_1");
    expect(alreadyUploaded(again, hash, [])).toBeNull();
    expect(alreadyUploaded(again, fileHash(Buffer.from("다른 사진")), [{ id: "e_1" }])).toBeNull();
  });
});

describe("지출 추가 링크", () => {
  it("만든 링크를 앱이 읽으면 같은 내용이 나온다", () => {
    const args = parseArgs(["share", "add-link", "--date", "2026/11/18", "--amount", "26,400원", "--item", "행사 다과", "--merchant", "다온마트", "--payment", "개인", "--payer", "이회원", "--project", "자원봉사자 워크숍", "--budget", "회의·행사비", "--memo", "간식 샀어요"],
      { value: ["date", "amount", "item", "merchant", "purpose", "project", "budget", "payment", "payer", "memo"] });
    const made = addLink("https://open-receipt.org", prefillOf(args));
    expect(made.changed).toEqual([]);
    expect(made.link.startsWith("https://open-receipt.org/app#add?")).toBe(true);
    expect(parsePrefill(made.link.slice(made.link.indexOf("#")))).toEqual({ date: "2026-11-18", amount: 26400, item: "행사 다과", merchant: "다온마트", paymentMethod: "personal", payer: "이회원", project: "자원봉사자 워크숍", budgetCategory: "회의·행사비", memo: "간식 샀어요" });
  });
  it("링크가 받지 못하는 환불은 만들 때 막고, 잘린 칸은 알려 준다", () => {
    expect(() => prefillOf(parseArgs(["--amount", "-5000"], { value: ["amount"] }))).toThrow(UsageError);
    const long = addLink("https://x.test", { item: "가".repeat(150) });
    expect(long.changed).toEqual(["item"]);
  });
});
