// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 예전 화면 알아내기 (메신저 안의 브라우저가 붙들고 있는 화면).
 */
import { describe, expect, it } from "vitest";
import { appChunks, freshUrl, FRESH_WAIT_MS, isStale, justRetried } from "@/lib/fresh";

const OLD = "https://x.test/_next/static/chunks/app/app/page-9f307edfdcec21f9.js";
const LAYOUT = "https://x.test/_next/static/chunks/app/layout-f799c4b735273b00.js";
const html = (page: string, layout = "layout-f799c4b735273b00.js") => `<html><script src="/_next/static/chunks/webpack-aaaa.js"></script><script src="/_next/static/chunks/app/${layout}"></script><script src="/_next/static/chunks/app/app/${page}" async=""></script></html>`;
const MINE = ["app/app/page-9f307edfdcec21f9.js", "app/layout-f799c4b735273b00.js"];

describe("예전 화면 알아내기", () => {
  it("지금 주소의 화면을 이루는 코드 파일만 추린다", () => {
    const urls = [OLD, LAYOUT, OLD, "https://x.test/_next/static/chunks/4bd1b696-100b9d70ed4e49c1.js", "https://x.test/_next/static/chunks/app/guide/page-1111111111111111.js"];
    expect(appChunks(urls, "/app").sort()).toEqual([...MINE].sort());
    expect(appChunks(urls, "/guide").sort()).toEqual(["app/guide/page-1111111111111111.js", "app/layout-f799c4b735273b00.js"]);
  });
  it("개발 서버의 파일에는 지문이 없어 견주지 않는다", () => {
    expect(appChunks(["http://localhost:3000/_next/static/chunks/app/app/page.js"], "/app")).toEqual([]);
    expect(isStale([], html("page-1111111111111111.js"))).toBe(false);
  });
  it("서버가 같은 파일을 가리키면 지금 화면이 최신이다", () => {
    expect(isStale(MINE, html("page-9f307edfdcec21f9.js"))).toBe(false);
  });
  it("앱 화면의 파일만 바뀌어도 예전 화면이다", () => {
    expect(isStale(MINE, html("page-82785e10cfa1dcc8.js"))).toBe(true);
  });
  it("바깥 틀의 파일만 바뀌어도 예전 화면이다", () => {
    expect(isStale(MINE, html("page-9f307edfdcec21f9.js", "layout-0000000000000000.js"))).toBe(true);
  });
  it("화면이 아닌 답(오류 문구, 빈 답)으로는 판단하지 않는다", () => {
    expect(isStale(MINE, "")).toBe(false);
    expect(isStale(MINE, "Too Many Requests")).toBe(false);
    expect(isStale(MINE, `<script src="/_next/static/chunks/app/guide/page-1111111111111111.js"></script>`)).toBe(false);
  });
  it("새 주소는 캐시에 걸리지 않게 표식을 붙이고, 초대 링크는 그대로 둔다", () => {
    expect(freshUrl("/app", "#join=abc.def", 1700000000000)).toBe("/app?v=1700000000000#join=abc.def");
    expect(freshUrl("/app", "", 5)).toBe("/app?v=5");
  });
  it("방금 다시 열었으면 또 열지 않는다", () => {
    expect(justRetried(null, 1000)).toBe(false);
    expect(justRetried("깨짐", 1000)).toBe(false);
    expect(justRetried("1000", 1000 + FRESH_WAIT_MS - 1)).toBe(true);
    expect(justRetried("1000", 1000 + FRESH_WAIT_MS + 1)).toBe(false);
  });
});
