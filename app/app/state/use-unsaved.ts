// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 적던 지출 (lib/unsaved.ts, 설계 D3). 저장하지 않은 지출 추가 화면의 내용을 이 탭이 살아 있는 동안 보관한다.
 *
 *   kept               이 탭에 남아 있는 적던 지출. 없으면 null
 *   keep(draft)        남긴다. 남길 것이 없거나 남기지 못했으면 false
 *   clear()            적던 지출과 임시 자리의 사진을 지운다 (확정했거나 버렸을 때)
 *   keepPhoto / loadPhoto / dropPhoto   올린 사진의 임시 자리
 *
 * 칸 값은 탭의 sessionStorage에, 사진은 사진 보관함(IndexedDB)의 임시 자리에 둔다. 둘 다 지금 열린 공간의 이름표를 붙여,
 * 같은 탭에서 공간을 바꿔도 다른 공간의 목록에는 보이지 않는다.
 * 규칙(남길 만한지, 이어 쓸 단계)은 lib/unsaved.ts에 있다. 화면 문구는 여기 없다.
 */
"use client";

import { useEffect, useState } from "react";
import { scopedKV } from "@/lib/spaces";
import type { KV } from "@/lib/storage";
import { clearUnsaved, dropUnsavedPhoto, keepUnsaved, keepUnsavedPhoto, loadUnsaved, loadUnsavedPhoto, type Unsaved } from "@/lib/unsaved";
import { activeSlot, deviceOriginals } from "./device";

/** sessionStorage를 못 쓰는 환경(사생활 보호 모드 등)에서 대신 쓰는 빈 저장소. 아무것도 남지 않는다. */
const NOWHERE: KV = { getItem: () => null, setItem: () => { throw new Error("no session storage"); }, removeItem: () => {} };
/** 이 탭의 저장소 가운데 지금 열린 공간의 것 */
function tabKV(): KV {
  try { return scopedKV(window.sessionStorage, activeSlot()); } catch { return NOWHERE; }
}

export function useUnsaved({ ready }: { ready: boolean }) {
  const [kept, setKept] = useState<Unsaved | null>(null);
  useEffect(() => { if (ready) setKept(loadUnsaved(tabKV())); }, [ready]);

  /** 적던 지출을 남긴다. 화면이 닫히는 길(pagehide)에서도 부르므로 여기서는 기다리는 일을 하지 않는다. */
  const keep = (draft: Unsaved): boolean => {
    const ok = keepUnsaved(tabKV(), draft);
    setKept(ok ? loadUnsaved(tabKV()) : null);
    return ok;
  };
  const clear = () => {
    clearUnsaved(tabKV());
    void dropUnsavedPhoto(deviceOriginals, tabKV());
    setKept(null);
  };

  return {
    kept, keep, clear,
    /** 지금 저장소에 남아 있는 것을 바로 읽는다 (state가 아직 따라오지 못했을 때) */
    peek: () => loadUnsaved(tabKV()),
    keepPhoto: (image: string) => keepUnsavedPhoto(deviceOriginals, tabKV(), image),
    loadPhoto: () => loadUnsavedPhoto(deviceOriginals, tabKV()),
    dropPhoto: () => dropUnsavedPhoto(deviceOriginals, tabKV()),
  };
}
export type UnsavedModule = ReturnType<typeof useUnsaved>;
