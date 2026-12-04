// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 브라우저 방문 기록(주소)을 고쳐 쓰는 길. 앱 화면(/app)은 주소를 이것으로만 바꾼다.
 *
 * Next.js의 라우터는 주소를 자기 상태(canonicalUrl)로 들고 있다가, 상태가 바뀔 때마다 조금 뒤에
 * history.replaceState로 주소를 그 값으로 다시 쓴다. 뒤로 가기와 window.history.pushState도 그 상태를 거친다.
 * 화면을 빠르게 잇달아 옮기면 그 뒤늦은 다시 쓰기가 새로 쌓은 칸의 주소를 앞 화면의 주소로 덮었다
 * (목록 → 검토 → 상세 → 뒤로 가기가 검토가 아니라 목록으로 갔다).
 *
 * 앱 화면은 페이지가 하나이고 어느 화면인지는 이 앱이 직접 정하므로 이렇게 한다:
 *   - 주소는 Next.js가 감싸지 않은 원래 함수로 쓰고 칸의 state는 비워 둔다 (pushUrl, replaceUrl).
 *     state가 빈 칸은 Next.js가 뒤로 가기에서 건드리지 않는다.
 *   - 앱 화면이 떠 있는 동안에는 Next.js가 하는 다시 쓰기가 주소를 바꾸지 못하게 한다 (holdUrl).
 *     Next.js가 칸에 적어 두는 자기 state는 그대로 적힌다. 다른 페이지로 가는 이동(pushState)은 막지 않는다.
 */
const call = (fn: History["pushState"], url: string) => fn.call(window.history, null, "", url);

/** 방문 기록에 한 칸 쌓는다. */
export const pushUrl = (url: string) => call(History.prototype.pushState, url);
/** 방문 기록의 지금 칸을 고쳐 쓴다. */
export const replaceUrl = (url: string) => call(History.prototype.replaceState, url);
/** 지금 주소 (경로부터 `#` 뒤까지) */
export const hereUrl = () => window.location.pathname + window.location.search + window.location.hash;

/** 앱 화면이 주소를 쥐고 있는 중인지 */
let holding = 0;
let guarded = false;
/**
 * 앱 화면이 떠 있는 동안 Next.js의 다시 쓰기(replaceState에 자기 표식 __NA를 실어 부른다)가 주소를 바꾸지 못하게 한다.
 * 돌려주는 함수를 부르면 놓는다. 감싼 함수는 한 번만 얹고 떼지 않는다 (뗄 때 그 위에 얹힌 Next.js의 것까지 떼어지지 않게).
 */
export function holdUrl(): () => void {
  if (!guarded) {
    guarded = true;
    const h = window.history;
    const inner = h.replaceState;
    h.replaceState = function replaceState(data: any, unused: string, url?: string | URL | null) {
      return inner.call(h, data, unused, holding > 0 && data?.__NA ? hereUrl() : url);
    };
  }
  holding += 1;
  return () => { holding -= 1; };
}
