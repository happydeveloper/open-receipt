// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 공간 (한 기기에서 여러 장부). 공간 목록, 만들기, 열기, 지우기.
 * 공간을 바꾸면 화면을 새로 열어 그 공간의 기록과 설정을 처음부터 읽는다.
 * 화면 문구는 여기 없다. 만들지 못했거나 지운 결과를 값으로 돌려주고, 무슨 말로 보일지는 화면이 정한다.
 */
"use client";

import { useMemo, useState } from "react";
import { deviceMasked as allMasked, deviceOriginals as allOriginals } from "@/lib/originals";
import { devicePoints } from "@/lib/restore";
import { addSpace, describeSpace, dropSpace, loadSpaces, newSlot, openSpace, saveSpaces, SPACE_MAX, spaceOfWorkspace, wipeSpace, type SpaceInfo } from "@/lib/spaces";
import type { Workspace } from "@/lib/sync-crypto";
import { activeSlot } from "./device";
import { replaceUrl } from "./history";
import type { View } from "./types";

export interface SpacesDeps {
  ready: boolean;
  view: View;
  /** 지금 공간의 단체 이름, 기록 수, 연결. 바뀌면 목록을 다시 읽는다 */
  org: string;
  count: number;
  ws: Workspace | null;
  /** 지금 공간에서 시작하기를 마쳤는지 */
  onboarded: boolean;
}

/**
 * 초대 링크로 들어왔을 때: 이 기기의 다른 공간이 이미 그 단체 공간에 참여해 있으면 그 공간을 연다(화면을 새로 연다).
 * 열었으면 true. 그 밖에는 지금 공간에서 참여 화면을 연다.
 */
export function reopenInJoinedSpace(workspaceId: string): boolean {
  const all = loadSpaces(window.localStorage);
  const home = spaceOfWorkspace(window.localStorage, all, workspaceId);
  if (home === null || home === all.active) return false;
  saveSpaces(window.localStorage, openSpace(all, home));
  replaceUrl(window.location.pathname);
  window.location.reload();
  return true;
}

export function useSpaces({ ready, view, org, count, ws, onboarded }: SpacesDeps) {
  const [tick, setTick] = useState(0);
  const rows: SpaceInfo[] = useMemo(
    () => (ready && (view === "settings" || view === "intro" || view === "list") ? loadSpaces(window.localStorage).list.map((x) => describeSpace(window.localStorage, x.slot)) : []),
    // 지금 공간의 이름, 건수, 연결이 바뀌면 다시 읽는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, view, org, count, ws, tick],
  );
  /** 공간을 바꾼다. 화면을 새로 열어 그 공간의 기록과 설정을 처음부터 읽는다. */
  function open(slot: string) {
    saveSpaces(window.localStorage, openSpace(loadSpaces(window.localStorage), slot));
    window.location.assign(window.location.pathname);
  }
  /** 빈 공간을 만들어 연다. 만들지 못했으면 이유를 돌려준다: full(개수 한도), nospace(저장 공간 부족). */
  function create(): "full" | "nospace" | undefined {
    const all = loadSpaces(window.localStorage);
    if (all.list.length >= SPACE_MAX) return "full";
    if (!saveSpaces(window.localStorage, addSpace(all, newSlot()))) return "nospace";
    window.location.assign(window.location.pathname);
  }
  /** 빈 공간을 만들어 열되 주소는 그대로 둔다. 주소의 초대 링크가 남아, 새 공간에서 참여 화면이 다시 열린다. */
  function createHere() {
    saveSpaces(window.localStorage, addSpace(loadSpaces(window.localStorage), newSlot()));
    window.location.reload();
  }
  /**
   * 이 기기에서 공간을 지운다. 지금 열린 공간을 지우면 남은 첫 공간이 열린다(reopened).
   * 다른 공간을 지웠으면 removed, 지울 수 없는 공간이면 kept를 돌려준다.
   */
  async function remove(slot: string): Promise<"kept" | "reopened" | "removed"> {
    const all = loadSpaces(window.localStorage);
    const next = dropSpace(all, slot);
    if (next === all) return "kept";
    // 그 공간의 복구 지점과, 복구 지점만 가리키던 사진도 함께 지운다.
    await wipeSpace(window.localStorage, slot, [allMasked, allOriginals], devicePoints);
    saveSpaces(window.localStorage, next);
    if (slot === all.active) { window.location.assign(window.location.pathname); return "reopened"; }
    setTick((n) => n + 1);
    return "removed";
  }
  /** 아무것도 적지 않은 공간이고 다른 공간이 있으면, 이 공간을 없애고 돌아갈 수 있다. */
  const canAbandon = rows.length > 1 && !onboarded && count === 0 && !ws;

  return { rows, open, create, createHere, remove, canAbandon, active: activeSlot, max: SPACE_MAX };
}
export type SpacesModule = ReturnType<typeof useSpaces>;
