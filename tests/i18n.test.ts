// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 소개 페이지와 사용 안내의 언어별 문장: 모든 언어가 같은 모양이고, 빠진 문장이나 어긋난 사진이 없다.
 */
import { describe, expect, it } from "vitest";
import { GUIDE, LANDING } from "@/lib/copy";
import { DEFAULT_LOCALE, fill, LOCALE_NAMES, localeAlternates, localePath, LOCALES } from "@/lib/i18n";

/** 비어 있어도 되는 자리: 앱 언어 안내(한국어에서는 비움), 굵은 말 없는 목록 줄 */
const MAY_BE_EMPTY = /(^|\.)appNotice$|\.tools\.\d+\.0$/;

/** 두 문장 묶음의 모양(열쇠, 목록 길이, {자리})이 같은지 훑어, 다른 곳의 길을 모은다. */
function diff(base: unknown, other: unknown, path: string, out: string[]) {
  if (typeof base === "string") {
    if (typeof other !== "string") return void out.push(`${path}: 글이 아님`);
    if (!other.trim() && !MAY_BE_EMPTY.test(path)) out.push(`${path}: 비어 있음`);
    const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    if (slots(base) !== slots(other)) out.push(`${path}: 채울 자리가 다름`);
    return;
  }
  if (Array.isArray(base)) {
    if (!Array.isArray(other) || other.length !== base.length) return void out.push(`${path}: 목록 길이가 다름`);
    return base.forEach((b, i) => diff(b, other[i], `${path}.${i}`, out));
  }
  if (base && typeof base === "object") {
    const b = base as Record<string, unknown>, o = (other ?? {}) as Record<string, unknown>;
    for (const k of new Set([...Object.keys(b), ...Object.keys(o)])) {
      if (!(k in b) || !(k in o)) out.push(`${path}.${k}: 한쪽에만 있음`);
      else diff(b[k], o[k], `${path}.${k}`, out);
    }
  }
}

describe("언어별 문장", () => {
  const others = LOCALES.filter((l) => l !== DEFAULT_LOCALE);

  it("모든 언어에 이름과 문장 묶음이 있다", () => {
    for (const l of LOCALES) {
      expect(LOCALE_NAMES[l]).toBeTruthy();
      expect(LANDING[l]).toBeTruthy();
      expect(GUIDE[l]).toBeTruthy();
    }
  });

  it("소개 페이지: 다른 언어의 문장이 한국어와 같은 모양이고, 사진 이름이 같다", () => {
    for (const l of others) {
      const out: string[] = [];
      diff(LANDING.ko, LANDING[l], "landing", out);
      expect(out, l).toEqual([]);
      expect(LANDING[l].how.steps.map((s) => s.shots.map((x) => x[0]))).toEqual(LANDING.ko.how.steps.map((s) => s.shots.map((x) => x[0])));
    }
  });

  it("사용 안내: 역할, 단계, 사진이 한국어와 같다", () => {
    for (const l of others) {
      const out: string[] = [];
      diff(GUIDE.ko, GUIDE[l], "guide", out);
      // 덧붙이는 설명(tip)은 있는 단계와 없는 단계가 언어마다 같아야 한다 → "한쪽에만 있음"으로 잡힌다
      expect(out, l).toEqual([]);
      expect(GUIDE[l].roles.map((r) => r.id)).toEqual(GUIDE.ko.roles.map((r) => r.id));
      expect(GUIDE[l].roles.map((r) => r.steps.map((s) => s.shot))).toEqual(GUIDE.ko.roles.map((r) => r.steps.map((s) => s.shot)));
    }
  });

  it("영어 소개 페이지에 옮기지 않은 한국어가 남아 있지 않다", () => {
    expect(JSON.stringify(LANDING.en)).not.toMatch(/[가-힣]/);
  });
});

describe("언어별 주소", () => {
  it("기본 언어는 주소가 그대로고, 다른 언어는 앞에 언어가 붙는다", () => {
    expect(localePath("ko", "/")).toBe("/");
    expect(localePath("ko", "/guide")).toBe("/guide");
    expect(localePath("en", "/")).toBe("/en");
    expect(localePath("en", "/guide")).toBe("/en/guide");
  });

  it("검색 엔진에 알리는 주소에 모든 언어와 기본값이 들어 있다", () => {
    expect(localeAlternates("en", "/guide")).toEqual({ canonical: "/en/guide", languages: { ko: "/guide", en: "/en/guide", "x-default": "/guide" } });
  });

  it("자리를 채운다. 모르는 자리는 그대로 둔다", () => {
    expect(fill("{name} {i} / {n}", { name: "등록자", i: 3, n: 18 })).toBe("등록자 3 / 18");
    expect(fill("{x}단계", {})).toBe("{x}단계");
  });
});
