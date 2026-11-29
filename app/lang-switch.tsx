// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 소개 페이지와 사용 안내의 언어 고르기. 같은 페이지의 다른 언어 주소로 가는 보통 링크라 스크립트 없이도 동작한다.
 * 머리말에서는 자리를 아끼려고 지금 언어를 빼고 보여 준다 (compact).
 */
"use client";

import { useEffect } from "react";
import { DEFAULT_LOCALE, LOCALE_NAMES, LOCALES, localePath, type Locale, type LocalizedPath } from "@/lib/i18n";

export function LangSwitch({ locale, path, label, compact }: { locale: Locale; path: LocalizedPath; label: string; compact?: boolean }) {
  return (
    <nav className="lp-lang" aria-label={label} data-testid="lang-switch">
      {LOCALES.filter((l) => !compact || l !== locale).map((l) =>
        l === locale
          ? <span key={l} aria-current="true" lang={l}>{LOCALE_NAMES[l]}</span>
          : <a key={l} href={localePath(l, path)} hrefLang={l} lang={l}>{LOCALE_NAMES[l]}</a>)}
    </nav>
  );
}

/**
 * 문서 전체의 언어 표시(<html lang>)를 이 페이지의 언어로 맞춘다.
 * 바탕 틀(app/layout.tsx)은 모든 페이지가 함께 써서 한국어로 고정되어 있다. 본문에는 서버에서부터 lang이 붙어 있고, 여기서는 문서 쪽을 마저 맞춘다.
 */
export function useHtmlLang(locale: Locale) {
  useEffect(() => {
    document.documentElement.lang = locale;
    return () => { document.documentElement.lang = DEFAULT_LOCALE; };
  }, [locale]);
}
