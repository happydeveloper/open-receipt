// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 주소와 화면 맞추기: `?view=`를 읽고 쓰는 규칙. `#` 뒤(초대 링크 등)와 모르는 이름(`?v=`)은 건드리지 않는다.
 */
import { describe, expect, it } from "vitest";
import { freshUrl } from "@/lib/fresh";
import { parseRoute, routeUrl, sameRoute, VIEWS, type Route } from "@/lib/route";

describe("주소에서 화면 읽기", () => {
  it("아는 화면 이름은 그 화면이다. 맨 앞의 ?는 있어도 없어도 된다", () => {
    for (const view of VIEWS.filter((v) => v !== "detail")) expect(parseRoute(`?view=${view}`)).toEqual({ view });
    expect(parseRoute("view=review")).toEqual({ view: "review" });
  });
  it("view가 없거나 모르는 값이면 null이다 (기기 상태로 첫 화면을 정한다)", () => {
    expect(parseRoute("")).toBeNull();
    expect(parseRoute("?")).toBeNull();
    expect(parseRoute("?view=")).toBeNull();
    expect(parseRoute("?view=admin")).toBeNull();
    expect(parseRoute("?View=list")).toBeNull();
    expect(parseRoute("?id=e_1")).toBeNull();
  });
  it("상세는 id가 있어야 한다. 없거나 터무니없이 길면 null이다", () => {
    expect(parseRoute("?view=detail&id=e_abc_123")).toEqual({ view: "detail", id: "e_abc_123" });
    expect(parseRoute("?view=detail")).toBeNull();
    expect(parseRoute("?view=detail&id=")).toBeNull();
    expect(parseRoute("?view=detail&id=%20")).toBeNull();
    expect(parseRoute(`?view=detail&id=${"x".repeat(101)}`)).toBeNull();
    // 다른 화면에 붙은 id는 버린다
    expect(parseRoute("?view=list&id=e_1")).toEqual({ view: "list" });
  });
  it("모르는 이름과 예전 화면 감지가 붙이는 v=, fresh=는 무시한다", () => {
    expect(parseRoute("?v=1764460800000&view=detail&id=seed-print&fresh=1&utm_source=x")).toEqual({ view: "detail", id: "seed-print" });
    expect(parseRoute("?v=1764460800000")).toBeNull();
    // lib/fresh.ts가 만든 주소에서도 # 뒤와 상관없이 읽힌다
    const url = new URL(freshUrl("/app", "#join=abc", 1764460800000), "https://open-receipt.org");
    expect(parseRoute(url.search)).toBeNull();
  });
});

describe("화면의 주소 만들기", () => {
  it("화면 이름을 ?view=에 싣고, 상세는 id를 함께 싣는다", () => {
    expect(routeUrl("/app", { view: "list" })).toBe("/app?view=list");
    expect(routeUrl("/app", { view: "detail", id: "e_1" })).toBe("/app?view=detail&id=e_1");
    expect(routeUrl("/ko/app", { view: "settings" })).toBe("/ko/app?view=settings");
    expect(routeUrl("/app", null)).toBe("/app");
  });
  it("# 뒤는 받은 그대로 붙인다 (초대 링크, 지출 추가 링크)", () => {
    const join = "#join=p.aaaaaaaaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    expect(routeUrl("/app", { view: "list" }, join)).toBe(`/app?view=list${join}`);
    const add = "#add?date=2026-11-18&amount=26400&item=행사 다과";
    expect(routeUrl("/app", { view: "add" }, add)).toBe(`/app?view=add${add}`);
    expect(routeUrl("/app", null, join)).toBe(`/app${join}`);
    expect(routeUrl("/app", { view: "list" }, "")).toBe("/app?view=list");
  });
  it("keep을 주면 화면과 상관없는 이름은 남기고, 앞의 view와 id는 새 화면의 것으로 바꾼다", () => {
    expect(routeUrl("/app", { view: "review" }, "", "?v=1764460800000&view=detail&id=e_1")).toBe("/app?view=review&v=1764460800000");
    expect(routeUrl("/app", null, "#x", "?view=list&v=7")).toBe("/app?v=7#x");
  });
  it("만든 주소를 다시 읽으면 같은 화면이다. id에 든 기호도 그대로 돌아온다", () => {
    const routes: Route[] = [...VIEWS.filter((v) => v !== "detail").map((view) => ({ view }) as Route), { view: "detail", id: "e_1" }, { view: "detail", id: "한글 id&x=1#y" }];
    for (const r of routes) {
      const url = new URL(routeUrl("/app", r, "#join=abc", "?v=9"), "https://open-receipt.org");
      expect(parseRoute(url.search)).toEqual(r);
      expect(url.hash).toBe("#join=abc");
      expect(url.pathname).toBe("/app");
    }
  });
  it("같은 화면인지 견준다. 상세는 같은 기록일 때만 같다", () => {
    expect(sameRoute({ view: "list" }, { view: "list" })).toBe(true);
    expect(sameRoute({ view: "list" }, { view: "review" })).toBe(false);
    expect(sameRoute({ view: "detail", id: "a" }, { view: "detail", id: "a" })).toBe(true);
    expect(sameRoute({ view: "detail", id: "a" }, { view: "detail", id: "b" })).toBe(false);
    expect(sameRoute(null, null)).toBe(true);
    expect(sameRoute(null, { view: "list" })).toBe(false);
  });
});
