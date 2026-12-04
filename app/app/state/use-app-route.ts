// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 화면 이동. 지금 보는 화면(at)을 들고, 주소의 `?view=`(상세는 `&id=`)와 맞춘다 (lib/route.ts, 설계 D2).
 *
 *   go(to)        화면을 옮긴다. 브라우저 방문 기록에 한 칸 쌓는다 (같은 화면이면 쌓지 않는다)
 *   replace(to)   옮길 때 하는 일 없이 화면만 바꾼다. 방문 기록의 지금 칸을 고쳐 쓴다 (앱을 열 때, 없는 기록의 상세를 목록으로 돌릴 때)
 *   back()        앞 화면으로 간다. 이 앱이 쌓은 칸이 없으면 지출 목록을 연다
 *   뒤로·앞으로 가기(popstate)를 받으면 주소를 읽어 그 화면으로 바꾼다
 *
 * - `#` 뒤(초대 링크, 지출 추가 링크)와 화면과 상관없는 이름(`?v=`)은 받은 그대로 둔다.
 * - 지출 추가의 단계는 주소에 싣지 않는다. 뒤로 가기는 지출 추가 화면을 떠나는 것이다.
 * - 주소는 state/history.ts의 두 길로만 바꾼다 (까닭은 그 파일에 있다).
 * - 화면끼리는 서로 부르지 않는다. 다른 화면으로 가려면 go를 부른다.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { parseRoute, routeUrl, sameRoute, type Route } from "@/lib/route";
import { hereUrl, holdUrl, pushUrl, replaceUrl } from "./history";
import type { View } from "./types";

/** 갈 곳. 상세는 어느 기록인지 함께 준다. */
export type Dest = Route | Exclude<View, "detail">;
const toRoute = (d: Dest): Route => (typeof d === "string" ? { view: d } : d);
const urlOf = (to: Route) => routeUrl(window.location.pathname, to, window.location.hash, window.location.search);

export interface RouteHooks {
  /** 화면이 바뀔 때마다 할 일 (go, back, 뒤로·앞으로 가기): 알림 지우기, 적던 지출 남기기, 모아 보는 화면에 들어갈 때 맞추기 */
  onMove(to: Route, from: Route): void;
  /** 뒤로·앞으로 가기로 닿은 화면을 지금 열 수 있는 화면으로 바꾼다 (시작 전 기기는 소개, 지출 추가는 목록) */
  settle(to: Route): Route;
}

export function useAppRoute(hooks: RouteHooks) {
  const [at, setAt] = useState<Route>({ view: "list" });
  /**
   * 지금 값의 거울. 주소가 바뀐 것을 듣는 쪽은 state가 아니라 이것을 읽는다.
   * trail은 이 화면을 연 뒤 이 앱이 지나온 칸의 주소이고 i는 그 가운데 지금 칸이다 (새로 고치면 처음부터 다시 센다).
   */
  const live = useRef({ at, hooks, trail: [] as string[], i: 0 });
  live.current.hooks = hooks;

  const show = (to: Route, from: Route) => {
    live.current.at = to; setAt(to);
    window.scrollTo(0, 0);
    live.current.hooks.onMove(to, from);
  };
  const rewrite = (url: string) => { replaceUrl(url); live.current.trail[live.current.i] = hereUrl(); };

  /** 화면을 옮긴다. 알림을 지우고 맨 위로 올린다. */
  const go = (dest: Dest) => {
    const to = toRoute(dest), from = live.current.at;
    if (!sameRoute(to, from)) {
      pushUrl(urlOf(to));
      const t = live.current;
      t.trail = [...t.trail.slice(0, t.i + 1), hereUrl()]; t.i = t.trail.length - 1;
    }
    show(to, from);
  };
  /** 옮길 때 하는 일 없이 화면만 바꾼다. url을 false로 주면 주소는 건드리지 않는다 (앱을 열 때의 첫 화면). */
  const replace = (dest: Dest, { url = true }: { url?: boolean } = {}) => {
    const to = toRoute(dest);
    rewrite(url ? urlOf(to) : hereUrl());
    live.current.at = to; setAt(to);
  };
  /** 앞 화면으로 간다. 이 앱이 쌓은 칸이 없으면(주소로 바로 열었으면) 앱을 벗어나지 않고 지출 목록을 연다. */
  const back = () => {
    if (live.current.i > 0) return window.history.back();
    const to: Route = { view: "list" }, from = live.current.at;
    rewrite(urlOf(to));
    show(to, from);
  };

  // 이 화면이 떠 있는 동안 주소는 이 앱이 쥔다 (state/history.ts).
  useEffect(() => holdUrl(), []);
  // 브라우저의 뒤로·앞으로 가기: 주소를 읽어 그 화면으로 바꾼다. 주소에 화면 이름이 없는 칸(앱을 연 첫 칸)은 목록으로 본다.
  useEffect(() => {
    const onPop = () => {
      const t = live.current, here = hereUrl(), from = t.at;
      // 지나온 칸 가운데 어디로 왔는지 맞춘다. 모르는 칸이면 여기서부터 다시 센다.
      if (t.trail[t.i - 1] === here) t.i -= 1;
      else if (t.trail[t.i + 1] === here) t.i += 1;
      else { t.trail = [here]; t.i = 0; }
      const asked = parseRoute(window.location.search) ?? { view: "list" };
      const to = t.hooks.settle(asked);
      if (!sameRoute(to, asked)) rewrite(urlOf(to));
      show(to, from);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    /** 지금 화면의 이름 */
    route: at.view as View,
    /** 지금 화면. 상세는 기록 id를 함께 갖는다 */
    at,
    go, replace, back,
  };
}
export type AppRoute = ReturnType<typeof useAppRoute>;
