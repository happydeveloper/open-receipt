// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 화면 맨 위에 띄우는 알림 두 줄: 오류(err)와 안내(toast).
 * 어느 화면에서든 한 줄씩만 보이고, 화면을 옮기면 둘 다 지운다 (틀이 go에 clear를 건다).
 */
"use client";

import { useState } from "react";

export function useNotices() {
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  const clear = () => { setErr(""); setToast(""); };
  return { err, toast, setErr, setToast, clear };
}
export type Notices = ReturnType<typeof useNotices>;
