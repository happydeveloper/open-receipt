// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 소개 페이지와 사용 안내의 언어. 한국어가 기본이고 주소에 언어가 붙지 않는다 (/, /guide).
 * 다른 언어는 주소 앞에 언어 이름이 붙는다 (/en, /en/guide).
 *
 * 언어를 더하려면:
 * 1. 아래 LOCALES와 LOCALE_NAMES에 넣는다.
 * 2. lib/copy/에 landing.<언어>.ts, guide.<언어>.ts를 만들고 lib/copy/index.ts에 건다 (빠진 문장은 형식 검사가 알려 준다).
 * 3. app/<언어>/page.tsx, app/<언어>/guide/page.tsx를 app/en/의 것을 본떠 만든다.
 */
import type { Metadata } from "next";

export const LOCALES = ["ko", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "ko";

/** 언어 고르기에 보이는 이름. 그 언어로 적는다. */
export const LOCALE_NAMES: Record<Locale, string> = { ko: "한국어", en: "English" };

/** 언어가 나뉜 페이지 */
export type LocalizedPath = "/" | "/guide";

/** 그 언어의 주소. 기본 언어는 주소가 그대로다. */
export function localePath(locale: Locale, path: LocalizedPath): string {
  if (locale === DEFAULT_LOCALE) return path;
  return path === "/" ? `/${locale}` : `/${locale}${path}`;
}

/** 검색 엔진에 알리는 언어별 주소 (hreflang). 언어를 모를 때(x-default)는 기본 언어로 보낸다. */
export function localeAlternates(locale: Locale, path: LocalizedPath): NonNullable<Metadata["alternates"]> {
  const languages: Record<string, string> = {};
  for (const l of LOCALES) languages[l] = localePath(l, path);
  languages["x-default"] = localePath(DEFAULT_LOCALE, path);
  return { canonical: localePath(locale, path), languages };
}

/** "{n}단계"의 {n} 같은 자리를 채운다. */
export function fill(text: string, vars: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
