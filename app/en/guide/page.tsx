// SPDX-License-Identifier: GPL-3.0-or-later
/** 사용 안내 (/en/guide), 영어. 화면은 app/guide-view.tsx, 문장은 lib/copy/guide.en.ts에 있다. */
import type { Metadata } from "next";
import { GUIDE } from "@/lib/copy";
import { localeAlternates } from "@/lib/i18n";
import { GuideView } from "../../guide-view";

const t = GUIDE.en;
export const metadata: Metadata = { title: t.meta.title, description: t.meta.description, alternates: localeAlternates("en", "/guide"), appleWebApp: { title: t.brand } };

export default function Page() {
  return <GuideView locale="en" t={t} />;
}
