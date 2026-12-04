// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 앱 본체 (/app)의 틀. 상태 모듈을 만들어 화면에 건네고, 첫 화면을 정하고, route 값으로 화면을 고른다.
 *
 *   intro 첫 방문 소개 (초대 링크로 왔으면 참여)   list 목록   add 지출 추가(사진 → 가림 → 에이전트 → 확정)
 *   bulk  영수증 여러 장 올리기   review 검토·마감   report 결산보고서   detail 기록 상세   settings 설정
 *
 * 나뉜 곳:
 *   state/    상태 모듈. 기록·설정(use-records), 서명 원장(use-ledger), 단체 공간(use-workspace),
 *             에이전트 셋(use-expense-agent, use-close-agent, use-group-agent), 공간(use-spaces),
 *             화면 이동(use-app-route), 복구 지점(use-restore), 적던 지출(use-unsaved),
 *             알림(use-notices), 예전 화면 감지(use-fresh), 사진·저장소 도우미
 *   screens/  화면 컴포넌트와 공통 부품(parts), 화면 입력값(inputs), 여러 화면이 함께 쓰는 동작(actions)
 *
 * 지키는 약속:
 *   - 기록을 바꾸는 길은 records.persist 하나다. persist가 바뀐 기록에 시각을 찍고, 기기에 저장하고,
 *     원장에 서명한 줄을 덧붙인다. 단체 공간과 맞추는 일은 기록이 바뀐 것을 본 use-workspace가 맡는다.
 *   - 화면끼리 서로 부르지 않는다. 다른 화면으로 가려면 nav.go를 부른다.
 *   - 어느 화면인지는 주소의 ?view=(상세는 &id=)에 싣는다. 뒤로 가기는 앱 안의 앞 화면으로 간다.
 *     소개와 참여는 주소가 아니라 기기 상태와 초대 링크(#join=)로 정한다. 지출 추가의 단계는 주소에 싣지 않는다.
 *   - 규칙은 여기에도 화면에도 두지 않는다. 상태 계산은 lib/status.ts, 에이전트 결과 반영은 lib/flow.ts,
 *     동기화는 lib/sync-client.ts, 서명은 lib/ledger.ts에 있고 불러 쓰기만 한다.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { parsePrefill } from "@/lib/prefill";
import { parseRoute, type Route } from "@/lib/route";
import { parseInvite } from "@/lib/sync-crypto";
import { lockedMsg, MISSING_RECORD, STORAGE_FULL, useActions } from "./screens/actions";
import { AddScreen } from "./screens/add";
import type { App, AppState } from "./screens/app";
import { BulkScreen } from "./screens/bulk";
import { DetailScreen } from "./screens/detail";
import { useScreenInputs } from "./screens/inputs";
import { IntroScreen } from "./screens/intro";
import { JoinScreen } from "./screens/join";
import { ListScreen } from "./screens/list";
import { Frame, Note } from "./screens/parts";
import { ReportScreen } from "./screens/report";
import { ReviewScreen } from "./screens/review";
import { SettingsScreen } from "./screens/settings";
import { useAppRoute } from "./state/use-app-route";
import { useCloseAgent } from "./state/use-close-agent";
import { useReturnAgent } from "./state/use-return-agent";
import { useExpenseAgent } from "./state/use-expense-agent";
import { useFresh } from "./state/use-fresh";
import { useGroupAgent } from "./state/use-group-agent";
import { useLedger } from "./state/use-ledger";
import { useNotices } from "./state/use-notices";
import { useRecords } from "./state/use-records";
import { useRestore } from "./state/use-restore";
import { reopenInJoinedSpace, useSpaces } from "./state/use-spaces";
import { useUnsaved } from "./state/use-unsaved";
import { useWorkspace } from "./state/use-workspace";

export default function Home() {
  const [ready, setReady] = useState(false);
  const notices = useNotices();
  const records = useRecords({
    blocked: (projects) => notices.setToast(lockedMsg(projects.join(", "))),
    saveFailed: () => notices.setToast(STORAGE_FULL),
  });
  const ledger = useLedger(records);
  const expenseAgent = useExpenseAgent();
  const closeAgent = useCloseAgent();
  const groupAgent = useGroupAgent();
  const workspace = useWorkspace({ records, ledger, ready, toast: notices.setToast, onProjectOpened: closeAgent.reset });
  const returnAgent = useReturnAgent({ records, stampNow: workspace.stampNow });
  /** 화면이 바뀔 때 할 일 가운데 화면 쪽 동작(act.leaving): 걸어 둔 되돌리기를 거두고, 적던 지출을 남긴다 */
  const leaving = useRef<(to: Route, from: Route) => void>(() => {});
  const nav = useAppRoute({
    onMove: (to, from) => {
      notices.clear();
      leaving.current(to, from);
      // 검토 목록과 결산보고서는 여럿이 올린 것을 모아 보는 화면이다. 들어갈 때 한 번 맞춰 최신으로 본다.
      // (가만히 있을 때는 서버를 부르지 않는다. 방금 맞췄으면 다시 부르지 않는다.)
      if ((to.view === "review" || to.view === "report") && workspace.latest().ws && workspace.sinceSync() > 15_000) void workspace.sync(undefined, true);
    },
    // 뒤로·앞으로 가기로 닿은 화면: 시작 전 기기는 소개를, 지출 추가는 (단계와 적던 내용이 주소에 없으므로) 목록을 연다.
    settle: (to) => {
      const now = records.latest();
      if (!now.settings.onboarded && now.list.length === 0) return { view: "intro" };
      return to.view === "add" ? { view: "list" } : to;
    },
  });
  const spaces = useSpaces({ ready, view: nav.route, org: records.settings.org, count: records.list.length, ws: workspace.ws, onboarded: records.settings.onboarded });
  const fresh = useFresh({ ready, syncing: workspace.syncing, view: nav.route });
  const restore = useRestore({ ready, records, workspace });
  const unsaved = useUnsaved({ ready });
  const inputs = useScreenInputs();
  const state: AppState = { ready, nav, notices, records, ledger, workspace, expenseAgent, closeAgent, groupAgent, returnAgent, spaces, restore, unsaved, fresh, inputs };
  const app: App = { ...state, act: useActions(state) };
  leaving.current = app.act.leaving;

  // 앱을 열 때 한 번: 기기에서 기록을 읽고 첫 화면을 정한다.
  useEffect(() => {
    // 초대 링크로 들어왔을 때: 이 기기의 다른 공간이 이미 그 단체 공간에 참여해 있으면 그 공간을 연다.
    // 그 밖에는 지금 공간에서 참여 화면을 연다. 참여하면 이 기기의 기록이 단체 공간에 합쳐진다.
    // (한때 연결된 기기에서는 묻지 않고 빈 공간을 따로 만들었는데, 기록이 사라진 것처럼 보이고 합쳐지지도 않았다. 따로 두는 것은 참여 화면에서 사람이 고른다.)
    const arrived = parseInvite(window.location.hash);
    if (arrived && reopenInJoinedSpace(arrived.id)) return;
    const { settings: st, list: loaded, full } = records.load();
    workspace.load();
    // 초대 링크로 들어왔으면 참여 화면을, 처음 온 사람에게는 소개를 먼저 보여 준다.
    const invite = parseInvite(window.location.hash);
    if (invite) {
      inputs.setJoinWs(invite);
      inputs.setDraft((d) => ({ ...d, submitter: st.submitter }));
      nav.replace("intro", { url: false });
    } else if (!st.onboarded && loaded.length === 0) nav.replace("intro", { url: false });
    else {
      // 쓰던 기기: 주소에 화면 이름이 있으면 그 화면을, 없으면 지금처럼 목록을 연다.
      // 지출 추가(?view=add)는 목록을 연다. 적던 지출이 남아 있으면 목록에 이어 쓰기 안내가 뜬다.
      const asked = parseRoute(window.location.search);
      if (asked && asked.view !== "add") nav.replace(asked, { url: false });
      else nav.replace("list", { url: !!asked });
    }
    // 지출 추가 링크로 들어왔으면 내용을 들고 있다가, 목록 화면이 열릴 때 지출 추가 화면을 연다 (처음 온 사람은 시작한 뒤에).
    if (!invite) app.act.holdPrefill(parsePrefill(window.location.hash));
    // 사진은 큰 보관함에서 불러와 채운 뒤에 화면을 연다.
    full.then((all) => { ledger.open(all); setReady(true); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 주소가 가리키는 상세의 기록이 이 기기에 없으면(지웠거나, 다른 기기의 주소를 열었다) 목록을 열고 알린다.
  const lost = ready && nav.at.view === "detail" && !records.list.some((e) => e.id === (nav.at as { id: string }).id);
  useEffect(() => {
    if (!lost) return;
    nav.replace("list"); notices.setToast(MISSING_RECORD);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lost]);

  if (!ready || lost) return <Frame title="열린영수증"><Note>불러오는 중…</Note></Frame>;

  switch (nav.route) {
    case "intro": return inputs.joinWs ? <JoinScreen app={app} /> : <IntroScreen app={app} />;
    case "bulk": return <BulkScreen app={app} />;
    case "settings": return <SettingsScreen app={app} />;
    case "detail": return <DetailScreen app={app} />;
    case "list": return <ListScreen app={app} />;
    case "review": return <ReviewScreen app={app} />;
    case "report": return <ReportScreen app={app} />;
    default: return <AddScreen app={app} />;
  }
}
