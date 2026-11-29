// SPDX-License-Identifier: GPL-3.0-or-later
/** 소개 페이지 (/), 한국어. 화면은 app/landing-view.tsx, 문장은 lib/copy/landing.ko.ts에 있다. */
import type { Metadata } from "next";
import { LANDING } from "@/lib/copy";
import { localeAlternates } from "@/lib/i18n";
import { LandingView } from "./landing-view";

const t = LANDING.ko;
export const metadata: Metadata = { title: t.meta.title, description: t.meta.description, alternates: localeAlternates("ko", "/") };

export default function Page() {
  return <LandingView locale="ko" t={t} />;
}
