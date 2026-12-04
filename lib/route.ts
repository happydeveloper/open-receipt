// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 주소와 화면 맞추기. 앱 화면은 `/app` 하나이고, 어느 화면인지는 주소의 `?view=`에 싣는다.
 *
 *   /app?view=list            지출 목록
 *   /app?view=detail&id=e_1   지출 한 건의 상세
 *
 * - 주소를 바꾸는 것은 화면(history.pushState)이 하고, 여기에는 주소와 화면 이름을 서로 바꾸는 순수 함수만 둔다.
 * - `#` 뒤는 건드리지 않는다. 초대 링크, 후원자용 보기, 지출 추가 링크가 쓰는 자리다 (lib/sync-crypto.ts, lib/prefill.ts).
 * - 모르는 이름은 무시한다. 예전 화면 감지(lib/fresh.ts)가 붙이는 `?v=`와 함께 쓰여도 같은 화면이 열린다.
 * - `view`가 없거나 모르는 값이면 null이다. 그때는 지금처럼 기기 상태로 첫 화면을 정한다.
 * - 지출 추가의 단계(올리기, 가림, 질문 …)는 주소에 싣지 않는다.
 */
export const VIEWS = ["intro", "list", "add", "bulk", "review", "report", "detail", "settings"] as const;
export type View = (typeof VIEWS)[number];
/** 화면 하나. 상세만 어느 기록인지(id)를 함께 갖는다. */
export type Route = { view: Exclude<View, "detail"> } | { view: "detail"; id: string };

/** 주소에 싣는 기록 id의 길이 한도. 이보다 길면 이 앱이 만든 id가 아니다 */
const MAX_ID = 100;
/** 화면을 정하는 데 쓰는 이름. routeUrl이 다시 쓰는 것도 이 둘뿐이다 */
const OWN = ["view", "id"];

/**
 * 주소의 `?` 부분을 읽는다 (맨 앞의 `?`는 있어도 없어도 된다).
 * 화면을 알 수 없으면 null: view가 없거나 모르는 값, 상세인데 id가 없거나 너무 긴 경우.
 */
export function parseRoute(search: string): Route | null {
  const q = new URLSearchParams(search.replace(/^\?/, ""));
  const view = q.get("view") ?? "";
  if (!(VIEWS as readonly string[]).includes(view)) return null;
  if (view !== "detail") return { view: view as Exclude<View, "detail"> };
  const id = (q.get("id") ?? "").trim();
  return id && id.length <= MAX_ID ? { view: "detail", id } : null;
}

/**
 * 화면의 주소를 만든다. hash(`#` 뒤)는 받은 그대로 붙인다.
 * keep에 지금 주소의 `?` 부분을 주면 화면과 상관없는 이름(`v=` 등)을 그대로 남긴다.
 * route가 null이면 화면 이름 없이 만든다 (기기 상태로 첫 화면을 정하는 예전 주소).
 */
export function routeUrl(pathname: string, route: Route | null, hash = "", keep = ""): string {
  const q = new URLSearchParams();
  if (route) {
    q.set("view", route.view);
    if (route.view === "detail") q.set("id", route.id);
  }
  for (const [k, v] of new URLSearchParams(keep.replace(/^\?/, ""))) if (!OWN.includes(k)) q.append(k, v);
  const s = q.toString();
  const tail = hash && !hash.startsWith("#") ? `#${hash}` : hash;
  return `${pathname}${s ? `?${s}` : ""}${tail}`;
}

/** 같은 화면인지. 상세는 같은 기록일 때만 같다. */
export function sameRoute(a: Route | null, b: Route | null): boolean {
  if (!a || !b) return a === b;
  return a.view === b.view && (a.view !== "detail" || a.id === (b as { id: string }).id);
}
