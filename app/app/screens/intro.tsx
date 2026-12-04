// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 첫 방문 소개 화면. 무엇을 하는 앱인지 알리고, 우리 단체로 시작하거나 데모로 둘러보게 한다.
 * 초대 링크로 들어온 사람에게는 틀이 이 화면 대신 참여 화면(join.tsx)을 보여 준다.
 * 쓰던 기기에서 설정의 "소개 다시 보기"로 열면 읽기만 하는 화면이다: 시작 양식과 데모 단추가 없어 기록이 바뀔 길이 없다.
 */
"use client";

import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { List, ListItem } from "@astryxdesign/core/List";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { EMPTY_SETTINGS, missingForStart, type Settings } from "@/lib/settings";
import type { App } from "./app";
import { Frame, Main, Note, Sub } from "./parts";

export function IntroScreen({ app }: { app: App }) {
  const { nav: { go }, notices: { err, setErr }, records: { keep, persist, setProject }, inputs: { draft, setDraft, startShared, setStartShared } } = app;
  /** 이미 쓰고 있는 공간인지. 그러면 소개만 보여 준다 */
  const started = app.records.settings.onboarded || app.records.list.length > 0;
  const { canAbandon, active: activeSlot } = app.spaces;
  const { leaveWorkspace, createWorkspace, loadDemo, removeSpace } = app.act;

  async function startOwn() {
    const next: Settings = { ...EMPTY_SETTINGS, org: draft.org.trim(), submitter: draft.submitter.trim(), approver: draft.approver.trim(), projects: draft.project.trim() ? [draft.project.trim()] : [], funder: draft.funder.trim(), onboarded: true };
    const miss = missingForStart(next);
    if (miss.length) return setErr(`${miss.join(", ")}을(를) 입력해 주세요.`);
    leaveWorkspace(); keep(next); persist([]); setProject(next.projects[0]); go("list");
    // 더 만든 공간을 여러 사람과 함께 쓰겠다고 골랐으면, 이 공간의 단체 공간과 초대 링크를 바로 만들어 보여 준다.
    if (canAbandon && startShared === "shared") { await createWorkspace(); go("settings"); }
  }

  const f = (k: keyof typeof draft, label: string, placeholder: string, optional = false) => (
    <TextInput id={`s-${k}`} label={optional ? `${label} (선택)` : label} value={draft[k]} placeholder={placeholder} onChange={(v) => setDraft((d) => ({ ...d, [k]: v }))} />
  );
  return (
    <Frame title="열린영수증">
      <VStack gap={2}>
        <Heading level={2}>지출 한 건마다 증빙 묶음을 완성합니다</Heading>
        <Text>회계 전담자가 없는 작은 단체·동아리·모임을 위한 AI 에이전트입니다. 영수증을 올리면 에이전트가 기록을 채우고, 모르는 것만 되묻고, 관련 공개 지침을 찾아 정산 가능한 기록으로 만들어 둡니다.</Text>
      </VStack>
      <Card>
        <List hasDividers edge="flush">
          <ListItem label={<Text weight="semibold">1. 영수증을 올립니다</Text>} description={<Text type="supporting" color="secondary">이름·카드번호는 직접 가립니다. AI에는 가린 사진만 보내고, 원본은 등록자와 승인자만 봅니다.</Text>} />
          <ListItem label={<Text weight="semibold">2. 에이전트가 정리합니다</Text>} description={<Text type="supporting" color="secondary">일자·금액·결제 방식을 읽고, 지난 기록을 참고하고, 목적이나 환급 여부처럼 알 수 없는 것만 여쭙니다.</Text>} />
          <ListItem label={<Text weight="semibold">3. 사람이 확정하고 승인합니다</Text>} description={<Text type="supporting" color="secondary">에이전트는 판정하지 않습니다. 확인할 항목만 알려 주고, 확정과 승인은 담당자가 합니다.</Text>} />
          <ListItem label={<Text weight="semibold">4. 결산보고서를 만들고 공유합니다</Text>} description={<Text type="supporting" color="secondary">등록자와 승인자는 각자 기기에서 함께 쓰고, 후원자는 링크로 결산보고서와 가린 영수증을 받아 봅니다.</Text>} />
        </List>
      </Card>
      {started ? <>
        <Note>이 기기에서 이미 쓰고 있는 공간입니다. 기록과 설정은 그대로입니다. 새로 시작하거나 데모로 바꾸려면 설정의 "위험한 작업"에서 하세요.</Note>
        <VStack className="grow" />
        <Main label="지출 목록으로" onClick={() => go("list")} />
        <Sub label="설정으로" onClick={() => go("settings")} />
      </> : <>
      <Note>기록은 이 기기에 저장됩니다. 여러 사람이 각자 기기에서 함께 쓰려면 시작한 뒤 설정에서 단체 공간을 만들어 초대 링크를 보내세요.</Note>
      <Card>
        <VStack gap={3}>
          <Heading level={3}>우리 단체로 시작하기</Heading>
          {err ? <Banner status="error" title={err} /> : null}
          {f("org", "단체 이름", "예: 다온 나눔모임")}
          {f("submitter", "내 이름 (기록을 올리는 사람)", "예: 김다온")}
          {f("approver", "승인하는 사람", "예: 박대표", true)}
          {f("project", "첫 사업·행사 이름", "예: 자원봉사자 워크숍")}
          {f("funder", "지원기관", "예: 서울시. 에이전트가 지침을 찾을 때 참고합니다.", true)}
          {canAbandon ? <>
            <SegmentedControl label="이 공간을 누구와 쓰나요" layout="fill" value={startShared} onChange={setStartShared}>
              <SegmentedControlItem value="shared" label="여러 사람과 함께" />
              <SegmentedControlItem value="solo" label="이 기기에서만" />
            </SegmentedControl>
            <Note>{startShared === "shared"
              ? "시작하면 이 공간의 초대 링크를 바로 만들어 보여 줍니다. 초대 링크는 공간마다 따로이고, 다른 공간의 링크로는 이 공간의 기록을 볼 수 없습니다."
              : "기록은 이 기기에만 저장됩니다. 나중에 설정에서 초대 링크를 만들 수 있습니다."}</Note>
          </> : null}
          <Main label="시작하기" onClick={startOwn} />
        </VStack>
      </Card>
      <Sub label="데모 데이터 불러오기" onClick={loadDemo} />
      <Note>데모는 가상 단체와 가상 지출 2건으로 바로 둘러볼 수 있습니다.</Note>
      {canAbandon ? <Sub label="만들지 않고 돌아가기" onClick={() => removeSpace(activeSlot())} /> : null}
      </>}
      <Button label="개발자 안내 (에이전트 API)" variant="ghost" href="/developers" />
    </Frame>
  );
}
