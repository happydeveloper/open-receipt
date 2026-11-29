// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 예전 화면이 떠 있는지 알아낸다.
 *
 * 메신저 안의 브라우저(카카오톡 등)는 한번 받은 화면을 오래 붙들고 있다가 그대로 다시 보여 주곤 한다.
 * 그러면 새로 배포한 뒤에도 예전 코드가 돌아, 고친 문제가 그대로 보이고 동기화도 예전 방식으로 된다.
 *
 * 방법: 지금 돌고 있는 코드 파일의 이름을, 서버에서 방금 받은 화면이 가리키는 이름과 견준다.
 * 코드 파일 이름에는 내용의 지문이 들어 있어서, 배포할 때마다 바뀐다. 서버가 가리키는 이름에 내 것이 없으면 예전 화면이다.
 * 설정이나 따로 둔 버전 번호 없이, 배포된 것 자체를 견주므로 어긋날 일이 없다.
 */

/**
 * 이 화면이 불러온 코드 파일 가운데, 지금 주소의 화면을 이루는 것 (지문이 든 것만).
 * 예: /app 이면 "app/layout-…js", "app/app/page-…js". 미리 받아 둔 다른 화면의 파일은 뺀다 (서버의 /app 화면에는 없는 것이 당연하다).
 * 개발 서버의 파일에는 지문이 없어 빈 목록이 된다.
 */
export function appChunks(urls: string[], pathname: string): string[] {
  const route = `${pathname.replace(/^\/+|\/+$/g, "")}/`;
  const out = new Set<string>();
  for (const u of urls) {
    const m = u.match(/\/_next\/static\/chunks\/app\/((?:[^/?#]+\/)*)([^/?#]+-[0-9a-f]{12,}\.js)/);
    if (m && (m[1] === "" || route.startsWith(m[1]))) out.add(`app/${m[1]}${m[2]}`);
  }
  return [...out];
}
/**
 * 서버에서 방금 받은 화면(html)이 같은 자리의 파일을 다른 지문으로 가리키면 예전 화면이다.
 * 내 파일이 그대로 있거나, 그 자리의 파일이 아예 안 보이면(오류 문구, 빈 답) 판단하지 않는다.
 */
export function isStale(mine: string[], html: string): boolean {
  return mine.some((file) => {
    if (html.includes(file)) return false;
    const stem = file.replace(/-[0-9a-f]{12,}\.js$/, "-");
    return new RegExp(`${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[0-9a-f]{12,}\\.js`).test(html);
  });
}

/** 새 화면을 받으려고 다시 연 시각을 적어 두는 자리 (같은 탭 안에서만) */
export const FRESH_KEY = "open-receipt:fresh-at";
/** 다시 열었는데도 예전 화면이면 또 열지 않고 이만큼 기다린다. 끝없이 다시 여는 일을 막는다 */
export const FRESH_WAIT_MS = 60_000;
/** 캐시에 걸리지 않는 새 주소. 초대 링크(# 뒤)는 그대로 둔다. */
export function freshUrl(pathname: string, hash: string, stamp: number): string {
  return `${pathname}?v=${stamp}${hash}`;
}
/** 방금 다시 열었는지 (그런데도 예전 화면이면 사람에게 알린다). */
export function justRetried(lastAt: string | null, now: number): boolean {
  const at = Number(lastAt);
  return Number.isFinite(at) && at > 0 && now - at < FRESH_WAIT_MS;
}
