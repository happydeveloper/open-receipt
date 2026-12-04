// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 복구 지점 (lib/restore.ts, 설계 D1). 기록을 통째로 바꾸는 동작 직전의 기록·설정·연결을 이 공간에 하나 남겨 두었다가 되돌린다.
 *
 *   keep(reason)   지금 모습을 복구 지점으로 남긴다. false면 남기지 못한 것이므로 부른 쪽이 기록을 바꾸지 않는다
 *   restore()      복구 지점의 기록·설정·연결로 되돌리고 복구 지점을 지운다. 되돌린 것이 무엇이었는지 돌려준다
 *   info           화면에 보일 "언제 · 무엇 전 · 기록 n건"의 자료. 없으면 null
 *   holds(key)     그 사진을 복구 지점이 가리키는지. 가리키는 동안에는 보관함에서 지우면 안 된다
 *
 * 되돌린 기록은 records.acceptRestored로 건넨다. 시각을 새로 찍지 않는다.
 * 화면 문구는 여기 없다. 결과를 값으로 돌려주고, 무슨 말로 보일지는 화면이 정한다.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { describePoint, devicePoints, dropPoint, keepPoint, loadPoint, makePoint, pointPhotoKeys, type PointInfo, type RestorePoint, type RestoreReason } from "@/lib/restore";
import { hydrateImages } from "@/lib/storage";
import { activeSlot, deviceMasked } from "./device";
import type { Records } from "./use-records";
import type { WorkspaceModule } from "./use-workspace";

export interface RestoreDeps {
  /** 기기에서 기록을 다 불러왔는지. 그 뒤에 이 공간의 복구 지점을 읽는다 */
  ready: boolean;
  records: Records;
  workspace: WorkspaceModule;
}

export function useRestore({ ready, records, workspace }: RestoreDeps) {
  const [point, setPoint] = useState<RestorePoint | null>(null);
  /** 지금 값의 거울. 비동기 코드와 사진을 지우는 쪽이 읽는다. */
  const live = useRef<{ point: RestorePoint | null; keys: Set<string> }>({ point: null, keys: new Set() });
  const set = (p: RestorePoint | null) => { live.current = { point: p, keys: new Set(pointPhotoKeys(p)) }; setPoint(p); };

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void loadPoint(devicePoints, activeSlot()).then((p) => { if (alive && p && !live.current.point) set(p); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  /** 지금의 기록·설정·연결을 복구 지점으로 남긴다. 앞서 남긴 것은 덮인다. 남기지 못했으면 false (앞의 것은 그대로 둔다). */
  async function keep(reason: RestoreReason): Promise<boolean> {
    const { list, settings } = records.latest();
    const next = makePoint(reason, list, settings, workspace.latest());
    if (!(await keepPoint(devicePoints, activeSlot(), next))) return false;
    set(next);
    return true;
  }
  /** 복구 지점으로 되돌린다. 되돌렸으면 그 복구 지점의 자료를, 복구 지점이 없으면 null을 돌려준다. */
  async function restore(): Promise<PointInfo | null> {
    const p = live.current.point ?? (await loadPoint(devicePoints, activeSlot()));
    if (!p) return null;
    // 사진은 보관함에 그대로 있다. 자리표시를 실제 사진으로 채워서 건넨다.
    const full = await hydrateImages(p.expenses, deviceMasked);
    const saved = records.acceptRestored(full, p.settings);
    workspace.relink(p.meta);
    // 되돌린 기록을 기기에 저장하지 못했으면 복구 지점을 남겨 둔다. 다시 되돌릴 수 있어야 한다.
    if (!saved) return describePoint(p);
    await dropPoint(devicePoints, activeSlot());
    set(null);
    return describePoint(p);
  }

  return {
    point, info: point ? describePoint(point) : null,
    keep, restore,
    holds: (key: string) => live.current.keys.has(key),
  };
}
export type RestoreModule = ReturnType<typeof useRestore>;
