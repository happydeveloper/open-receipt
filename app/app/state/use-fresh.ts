// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 예전 화면이면 새 화면으로 다시 연다 (lib/fresh.ts).
 * 메신저 안의 브라우저(카카오톡 등)는 받아 둔 화면을 그대로 다시 보여 주곤 해서, 배포한 뒤에도 예전 코드가 돈다.
 * 열 때, 다시 돌아왔을 때, 그리고 5분마다 서버의 화면과 견준다.
 */
"use client";

import { useEffect, useState } from "react";
import { appChunks, FRESH_KEY, freshUrl, isStale, justRetried } from "@/lib/fresh";
import { parseRoute, routeUrl } from "@/lib/route";
import { replaceUrl } from "./history";
import type { View } from "./types";

export function useFresh({ ready, syncing, view }: { ready: boolean; syncing: boolean; view: View }) {
  /** 서버에는 새 화면이 있는데 이 브라우저가 예전 화면을 보여 주고 있는지 */
  const [stale, setStale] = useState(false);
  useEffect(() => {
    let alive = true;
    // 다시 열 때 주소에 붙인 표식은 지운다 (초대 링크와 화면 이름은 그대로 둔다).
    if (/[?&]v=\d+/.test(window.location.search)) replaceUrl(routeUrl(window.location.pathname, parseRoute(window.location.search), window.location.hash));
    // 이 화면이 불러온 코드 파일: 화면에 적힌 것과, 브라우저가 실제로 받은 것을 모두 본다.
    const loaded = () => appChunks([...[...document.scripts].map((x) => x.src), ...performance.getEntriesByType("resource").map((x) => x.name)], window.location.pathname);
    const check = async () => {
      const mine = loaded();
      if (!mine.length || document.visibilityState !== "visible") return;
      try {
        const res = await fetch(`${window.location.pathname}?fresh=${Date.now()}`, { cache: "no-store", headers: { Accept: "text/html" } });
        if (res.ok && alive && isStale(mine, await res.text())) setStale(true);
      } catch { /* 연결이 없으면 다음에 다시 본다 */ }
    };
    void check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", check);
    const t = setInterval(check, 5 * 60_000);
    return () => { alive = false; clearInterval(t); document.removeEventListener("visibilitychange", check); window.removeEventListener("pageshow", check); };
  }, []);
  /** 캐시에 걸리지 않는 주소로 다시 연다. 기록은 기기에 저장되어 있어 그대로다. */
  const reload = () => {
    try { window.sessionStorage.setItem(FRESH_KEY, String(Date.now())); } catch { /* 적지 못해도 다시 연다 */ }
    window.location.replace(freshUrl(window.location.pathname, window.location.hash, Date.now()));
  };
  useEffect(() => {
    // 무언가 적고 있을 때는 끼어들지 않는다. 목록이나 첫 화면에 있을 때만 저절로 다시 연다.
    if (!stale || !ready || syncing || !(view === "list" || view === "intro")) return;
    let last: string | null = null;
    try { last = window.sessionStorage.getItem(FRESH_KEY); } catch { /* 읽지 못하면 처음으로 본다 */ }
    if (justRetried(last, Date.now())) return; // 방금 다시 열었는데도 예전 화면이다. 또 열지 않고 아래 안내를 보인다
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stale, ready, syncing, view]);

  return { stale, reload };
}
export type Fresh = ReturnType<typeof useFresh>;
