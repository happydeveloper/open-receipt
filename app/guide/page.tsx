// SPDX-License-Identifier: GPL-3.0-or-later
/** 사용 안내 (/guide), 한국어. 화면은 app/guide-view.tsx, 문장은 lib/copy/guide.ko.ts에 있다. */
import type { Metadata } from "next";
import { GUIDE } from "@/lib/copy";
import { localeAlternates } from "@/lib/i18n";
import { GuideView } from "../guide-view";

const t = GUIDE.ko;
export const metadata: Metadata = { title: t.meta.title, description: t.meta.description, alternates: localeAlternates("ko", "/guide") };

export default function Page() {
  return <GuideView locale="ko" t={t} />;
}
