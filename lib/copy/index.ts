// SPDX-License-Identifier: GPL-3.0-or-later
/** 언어별 문장 모음. 언어를 더하면 여기에 건다 (lib/i18n.ts의 안내 참고). */
import type { Locale } from "../i18n";
import { guideEn } from "./guide.en";
import { guideKo, type GuideCopy } from "./guide.ko";
import { landingEn } from "./landing.en";
import { landingKo, type LandingCopy } from "./landing.ko";

export const LANDING: Record<Locale, LandingCopy> = { ko: landingKo, en: landingEn };
export const GUIDE: Record<Locale, GuideCopy> = { ko: guideKo, en: guideEn };
