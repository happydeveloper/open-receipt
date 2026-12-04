// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 복구 지점. 기록을 통째로 바꾸는 동작(새로 시작, 데모로 바꾸기, 백업 가져오기) 직전의 모습을 남겨 두었다가 되돌린다.
 *
 * - 공간마다 하나뿐이다. 다음 복구 지점을 남기면 앞의 것은 덮인다. 낱개 삭제, 떼기, 합치기는 복구 지점을 쓰지 않는다.
 * - 담는 것: 기록 목록, 설정, 단체 공간 연결. 사진은 담지 않고 자리표시만 둔다 (사진은 보관함에 그대로 있다).
 *   그래서 복구 지점이 살아 있는 동안에는 그 기록들의 사진을 보관함에서 지우면 안 된다 (pointPhotoKeys).
 * - 남기지 못하면(저장 공간 부족, IndexedDB를 못 쓰는 환경) keepPoint가 false를 돌려준다. 그때는 호출한 쪽이 기록을 바꾸지 않는다.
 * - 되돌린 기록에는 시각을 새로 찍지 않는다. 단체 공간에서는 그 사이 다른 기기가 고친 것이 이긴다.
 *
 * 저장소는 PointStore 인터페이스로 받는다. 기기에서는 IndexedDB(devicePoints), 테스트에서는 메모리(memoryPoints)를 쓴다.
 * 여기에는 남기고 읽고 지우는 규칙만 둔다. 기록을 실제로 바꾸고 되돌리는 것은 화면의 상태 모듈이 한다.
 */
import { photoKey, slotsOf, mapPhotos, isPhoto } from "./photos";
import { normalizeSettings, type Settings } from "./settings";
import { LOCAL_IMAGE } from "./storage";
import { loadMeta, type SyncMeta } from "./sync-client";
import type { Expense } from "./types";

/** 복구 지점을 남긴 까닭: 새로 시작, 데모로 바꾸기, 백업 가져오기 */
export type RestoreReason = "start-over" | "demo" | "import";
export const RESTORE_REASONS: RestoreReason[] = ["start-over", "demo", "import"];
/** 화면에 보이는 이름 ("… 전 상태") */
export const RESTORE_LABEL: Record<RestoreReason, string> = { "start-over": "새로 시작", demo: "데모로 바꾸기", import: "백업 가져오기" };

export interface RestorePoint {
  /** 남긴 시각 */
  at: string;
  reason: RestoreReason;
  /** 그때의 기록 건수 */
  count: number;
  /** 그때의 지출 합계(원) */
  total: number;
  /** 그때의 기록. 사진 자리에는 자리표시(LOCAL_IMAGE)만 있다 */
  expenses: Expense[];
  settings: Settings;
  /** 그때의 단체 공간 연결과 동기화 상태. 연결되어 있지 않았으면 null */
  meta: SyncMeta | null;
}

/** 복구 지점을 두는 곳. 값은 글 한 덩어리다. put은 저장했으면 true, 못 했으면 false (던지지 않는다). */
export interface PointStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<boolean>;
  del(key: string): Promise<void>;
}
/** 공간마다 하나인 저장 이름. 첫 공간(자리 이름 "")도 같은 방식이다. */
export const pointKey = (slot: string) => `restore:${slot}`;

/**
 * 지금 모습으로 복구 지점을 만든다. 사진은 자리표시로 바꾼다 (이 기기가 아직 받지 못한 사진의 표시는 그대로 둔다).
 * 단체 공간에 연결되어 있지 않으면 meta는 null이다.
 */
export function makePoint(reason: RestoreReason, expenses: Expense[], settings: Settings, meta: SyncMeta | null, at: string = new Date().toISOString()): RestorePoint {
  return {
    at,
    reason,
    count: expenses.length,
    total: expenses.reduce((sum, e) => sum + (typeof e.amount === "number" && Number.isFinite(e.amount) ? e.amount : 0), 0),
    expenses: expenses.map((e) => mapPhotos(e, (img) => (isPhoto(img) ? LOCAL_IMAGE : img))),
    settings,
    meta: meta?.ws ? meta : null,
  };
}

/**
 * 복구 지점을 남긴다. 이 공간에 앞서 남긴 것이 있으면 덮는다.
 * 저장했으면 true. false면 남기지 못한 것이므로 기록을 바꾸면 안 된다 (앞서 남긴 것은 그대로일 수 있다).
 */
export async function keepPoint(store: PointStore, slot: string, point: RestorePoint): Promise<boolean> {
  try {
    const text = JSON.stringify(point);
    if (!(await store.put(pointKey(slot), text))) return false;
    // 적었다고 답했어도 읽어 보아 같은지 확인한다. 되돌릴 수 없는데 바꾸는 일이 없어야 한다.
    return (await store.get(pointKey(slot))) === text;
  } catch {
    return false;
  }
}

/** 이 공간의 복구 지점. 없거나 깨졌으면 null. */
export async function loadPoint(store: PointStore, slot: string): Promise<RestorePoint | null> {
  try {
    const d = JSON.parse((await store.get(pointKey(slot))) ?? "null");
    if (!d || typeof d !== "object" || typeof d.at !== "string" || !RESTORE_REASONS.includes(d.reason) || !Array.isArray(d.expenses)) return null;
    const expenses: Expense[] = d.expenses.filter((e: any) => e && typeof e === "object" && typeof e.id === "string" && e.evidence && typeof e.evidence === "object");
    // 깨진 기록이 빠졌으면 되돌린 뒤의 건수와 합계가 약속과 달라진다. 그런 복구 지점은 쓰지 않는다.
    if (expenses.length !== d.expenses.length) return null;
    const meta = d.meta && typeof d.meta === "object" ? loadMeta({ getItem: () => JSON.stringify(d.meta) }) : null;
    return { at: d.at, reason: d.reason, count: Number(d.count) || 0, total: Number(d.total) || 0, expenses, settings: normalizeSettings(d.settings), meta: meta?.ws ? meta : null };
  } catch {
    return null;
  }
}

/** 복구 지점을 지운다. 되돌린 뒤, 또는 이 공간을 지울 때 부른다. */
export async function dropPoint(store: PointStore, slot: string): Promise<void> {
  try {
    await store.del(pointKey(slot));
  } catch {
    /* 지우지 못해도 다음 복구 지점이 덮는다 */
  }
}

export interface PointInfo {
  /** 남긴 시각 */
  at: string;
  reason: RestoreReason;
  /** 무엇을 하기 전의 모습인지: "새로 시작", "데모로 바꾸기", "백업 가져오기" */
  label: string;
  /** 되돌리면 돌아오는 기록 건수와 합계 */
  count: number;
  total: number;
  /** 되돌리면 단체 공간 연결도 돌아오는지 */
  connected: boolean;
  /** 그때의 단체 이름 */
  org: string;
}
/** 화면에 보일 "언제 · 무엇 전 · 기록 n건"의 자료. 문구는 화면이 정한다. */
export function describePoint(point: RestorePoint): PointInfo {
  return { at: point.at, reason: point.reason, label: RESTORE_LABEL[point.reason], count: point.expenses.length, total: point.total, connected: !!point.meta?.ws, org: point.settings.org };
}

/**
 * 복구 지점이 가리키는 사진 이름 전부 (기록 id와 사진 이름). 복구 지점이 살아 있는 동안 보관함에서 지우면 안 되는 것들이다.
 * 공간을 지울 때는 이 사진들도 함께 지운다 (lib/spaces.ts의 wipeSpace).
 */
export function pointPhotoKeys(point: RestorePoint | null): string[] {
  if (!point) return [];
  return [...new Set(point.expenses.flatMap((e) => [photoKey(e.id), ...slotsOf(e).map((s) => s.key)]))];
}

/* ---------- 저장소 구현 ---------- */
/**
 * 이 기기의 복구 지점 보관함 (IndexedDB). 기록 목록 한 벌이 들어가므로 localStorage에 두지 않는다.
 * 사진 보관함(lib/originals.ts)과 데이터베이스를 따로 쓴다. 같은 데이터베이스에 보관함을 더하려면 버전을 올려야 하는데,
 * 그러면 배포를 앞 버전으로 되돌렸을 때 앞 버전이 사진 보관함을 열지 못한다.
 */
const DB = "open-receipt-restore";
const STORE = "points";
function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
/** 한 번의 거래. 끝까지 적힌 뒤(oncomplete)에 답한다. 저장 공간이 모자라면 거래가 중단되어 던진다. */
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await open();
  try {
    return await new Promise<T | null>((res, rej) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => res((req.result as T) ?? null);
      tx.onerror = () => rej(tx.error ?? req.error);
      tx.onabort = () => rej(tx.error ?? req.error);
    });
  } finally {
    db.close();
  }
}
export const devicePoints: PointStore = {
  get: async (key) => {
    try { return await run<string>("readonly", (s) => s.get(key)); } catch { return null; } // 사생활 보호 모드 등 IndexedDB를 못 쓰는 환경
  },
  put: async (key, value) => {
    try { await run("readwrite", (s) => s.put(value, key)); return true; } catch { return false; }
  },
  del: async (key) => {
    try { await run("readwrite", (s) => s.delete(key)); } catch { /* 지울 것이 없는 것과 같다 */ }
  },
};

/** 테스트용 보관함. full을 켜면 저장 공간이 가득 찬 것처럼 적지 못한다. */
export function memoryPoints(): PointStore & { data: Map<string, string>; full: boolean } {
  const data = new Map<string, string>();
  const store = {
    data,
    full: false,
    get: async (key: string) => data.get(key) ?? null,
    put: async (key: string, value: string) => {
      if (store.full) return false;
      data.set(key, value);
      return true;
    },
    del: async (key: string) => void data.delete(key),
  };
  return store;
}
