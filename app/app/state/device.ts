// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 지금 열려 있는 공간의 기기 저장소: 글 저장소(localStorage)와 사진 보관함(IndexedDB).
 * 상태 모듈과 화면은 저장소를 직접 고르지 않고 여기 것을 쓴다 (공간이 섞이지 않게).
 */
import { deviceMasked as allMasked, deviceOriginals as allOriginals } from "@/lib/originals";
import { MAX_PHOTO_CHARS } from "@/lib/photos";
import { loadSpaces, scopedBag, scopedKV } from "@/lib/spaces";
import { fitPhoto } from "./photo";

/** 지금 열려 있는 공간의 자리 이름. 공간을 바꾸면 화면을 새로 열기 때문에 한 번만 읽는다. */
let slotCache: string | null = null;
export const activeSlot = () => (slotCache ??= loadSpaces(window.localStorage).active);
/** 지금 열려 있는 공간의 저장소와 사진 보관함 (lib/spaces.ts) */
export const spaceKV = () => scopedKV(window.localStorage, activeSlot());
export const deviceMasked = scopedBag(allMasked, activeSlot);
export const deviceOriginals = scopedBag(allOriginals, activeSlot);

/** 원본 보관함을 감싼 것: 서버로 올리려고 꺼낼 때, 너무 큰 원본은 줄여서 건넨다 (줄인 것으로 보관함도 바꾼다). */
export const fittedOriginals: typeof deviceOriginals = {
  ...deviceOriginals,
  async get(id) {
    const have = await deviceOriginals.get(id);
    if (!have || have.length <= MAX_PHOTO_CHARS) return have;
    try {
      const small = await fitPhoto(have);
      await deviceOriginals.put(id, small);
      return small;
    } catch { return have; }
  },
};
