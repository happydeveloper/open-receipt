// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 단체 공간 참여 화면. 초대 링크(/app#join=…)로 들어왔을 때 소개 대신 보인다.
 * 이름과 역할을 받고, 암호로 잠긴 공간이면 암호가 맞는지 확인한 뒤 참여한다.
 * 참여하면 이 기기의 기록이 단체 공간에 합쳐진다. 섞고 싶지 않으면 새 공간으로 참여할 수 있다.
 */
"use client";

import { Banner } from "@astryxdesign/core/Banner";
import { Heading } from "@astryxdesign/core/Heading";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import type { Settings } from "@/lib/settings";
import { isLocked } from "@/lib/sync-crypto";
import { replaceUrl } from "../state/history";
import type { App } from "./app";
import { Frame, Main, Note, StaleBanner, Sub } from "./parts";

export function JoinScreen({ app }: { app: App }) {
  const { nav: { go }, notices: { err, setErr }, records, workspace, spaces, inputs } = app;
  const { list, settings } = records;
  const { meta } = workspace;
  const { draft, setDraft, joinWs, setJoinWs, joinPass, setJoinPass, joining, setJoining } = inputs;
  const { rows: spaceRows, canAbandon, active: activeSlot, max: SPACE_MAX } = spaces;
  const { removeSpace } = app.act;

  async function joinWorkspace() {
    if (!joinWs) return;
    const name = draft.submitter.trim();
    if (!name) return setErr("내 이름을 입력해 주세요.");
    let ws = joinWs;
    if (isLocked(joinWs)) {
      // 암호로 잠근 공간: 암호가 맞는지 서버의 기록을 풀어 확인한 뒤에야 참여한다.
      if (!joinPass.trim()) return setErr("단체 공간 암호를 입력해 주세요.");
      setJoining(true);
      try {
        const checked = await workspace.checkInvite(joinWs, joinPass);
        ws = checked.ws;
        const opened = checked.opened;
        if (opened === "wrong") return setErr("암호가 맞지 않습니다. 초대한 사람에게 암호를 다시 확인해 주세요.");
        if (opened === "none") return setErr("아직 만들어지지 않았거나 없어진 단체 공간입니다. 초대 링크를 다시 받아 주세요.");
        if (opened === "error") return setErr("단체 공간에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
      } finally {
        setJoining(false);
      }
      setJoinPass("");
    }
    const st: Settings = { ...records.latest().settings, submitter: name, role: draft.approver === "approver" ? "approver" : "submitter", onboarded: true };
    records.keep(st);
    workspace.join(ws);
    replaceUrl(window.location.pathname);
    setErr(""); setJoinWs(null); go("list");
    await workspace.sync(ws);
  }

  if (!joinWs) return null;
  return (
    <Frame title="단체 공간 참여">
      <VStack gap={2}>
        <Heading level={2}>초대받은 단체 공간에 참여합니다</Heading>
        <Text>{isLocked(joinWs)
          ? "참여하면 이 단체의 지출 기록을 이 기기에서도 보고, 올리고, 승인할 수 있습니다. 암호로 잠긴 공간이라, 초대한 사람에게 받은 암호를 넣어야 열립니다."
          : "참여하면 이 단체의 지출 기록을 이 기기에서도 보고, 올리고, 승인할 수 있습니다. 기록은 암호화되어 오가며 초대 링크를 가진 사람만 볼 수 있습니다."}</Text>
      </VStack>
      {err ? <Banner status="error" title={err} /> : null}
      <StaleBanner fresh={app.fresh} />
      {list.length > 0 || meta.ws ? (
        <VStack gap={2} data-testid="join-merge">
          <Banner status="warning" title={list.length > 0 ? `이 기기에 있던 기록 ${list.length}건도 단체 공간에 합쳐집니다.` : "지금 연결된 단체 공간 대신 이 단체 공간에 연결됩니다."}
            description={`기록은 지워지지 않고, 참여한 뒤 다른 구성원에게도 보입니다.${meta.ws && meta.ws.id !== joinWs.id ? " 이 기기는 지금 다른 단체 공간에 연결되어 있는데, 참여하면 그 연결이 이 단체 공간으로 바뀝니다." : ""} 다른 단체라서 기록을 섞고 싶지 않으면 아래에서 새 공간으로 참여하세요.`} />
          <Sub label="기록을 섞지 않고 새 공간으로 참여" isDisabled={spaceRows.length >= SPACE_MAX} onClick={() => {
            // 빈 공간을 만들어 연다. 주소의 초대 링크는 그대로 남아, 새 공간에서 참여 화면이 다시 열린다.
            spaces.createHere();
          }} />
        </VStack>
      ) : null}
      <TextInput id="j-name" label="내 이름" value={draft.submitter} placeholder="예: 박대표" onChange={(v) => setDraft((d) => ({ ...d, submitter: v }))} />
      {isLocked(joinWs) ? <TextInput id="j-pass" type="password" label="단체 공간 암호" value={joinPass} onChange={setJoinPass} /> : null}
      <SegmentedControl label="내 역할" layout="fill" value={draft.approver === "approver" ? "approver" : "submitter"} onChange={(v) => setDraft((d) => ({ ...d, approver: v }))}>
        <SegmentedControlItem value="submitter" label="기록을 올리는 사람" />
        <SegmentedControlItem value="approver" label="승인하는 사람" />
      </SegmentedControl>
      <Note>승인하는 사람으로 참여하면 승인할 때 내 이름이 승인자로 기록됩니다.</Note>
      <VStack className="grow" />
      <Main label={joining ? "확인하는 중…" : "참여하기"} isDisabled={joining} onClick={joinWorkspace} />
      <Sub label="참여하지 않기" onClick={() => { replaceUrl(window.location.pathname); if (canAbandon) return void removeSpace(activeSlot()); setJoinWs(null); setJoinPass(""); setErr(""); if (settings.onboarded || list.length) go("list"); }} />
    </Frame>
  );
}
