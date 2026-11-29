// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 모든 페이지의 바탕 틀. 글꼴·테마 스타일과 한국어 설정을 건다.
 * 다른 언어의 소개 페이지와 사용 안내(/en …)는 본문에 그 언어를 따로 표시한다 (app/lang-switch.tsx).
 */
import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Providers } from "./providers";

/**
 * 이 사이트의 주소. 언어별 주소(hreflang)처럼 온전한 주소로 적어야 하는 곳에 쓴다.
 * NEXT_PUBLIC_SITE_URL을 정하지 않으면 Vercel이 알려 주는 운영 주소를, 그것도 없으면 개발 서버 주소를 쓴다.
 */
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL
  || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "열린영수증",
  description: "영수증을 올리면 에이전트가 증빙 묶음을 완성합니다",
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "열린영수증", statusBarStyle: "default" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#16191d" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
