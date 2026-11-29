// SPDX-License-Identifier: GPL-3.0-or-later
import type { NextConfig } from "next";
import { securityHeaders } from "./lib/security-headers";

const nextConfig: NextConfig = {
  // 모든 응답에 보안 헤더를 붙인다. 오류 수집 도구를 붙였다면 그 주소를 connect에 넣는다 (lib/security-headers.ts).
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders({ dev: process.env.NODE_ENV !== "production" }) }];
  },
  // 기본 언어(한국어)는 주소에 언어가 붙지 않는다. /ko로 들어오면 붙지 않은 주소로 보낸다.
  async redirects() {
    return [
      { source: "/ko", destination: "/", permanent: true },
      { source: "/ko/guide", destination: "/guide", permanent: true },
    ];
  },
};

export default nextConfig;
