// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 검토 화면. 지금 보는 사업의 지출을 모아 보고, 보완이 필요한 건마다 다음 행동(승인·수정·보완)을 바로 누른다.
 * 같은 거래 찾기(묶음 에이전트)와 마감 점검 에이전트가 여기 있다. 에이전트는 문안만 준비하고 보내지 않는다.
 */
"use client";

import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { closingOf } from "@/lib/closing";
import { won } from "@/lib/report";
import { approvalBlock, openItems } from "@/lib/status";
import type { App } from "./app";
import { Frame, GroupCard, Log, Main, Note, Rows, Sub } from "./parts";

export function ReviewScreen({ app }: { app: App }) {
  const { nav: { go }, notices: { toast }, records, workspace, inputs } = app;
  const { settings, project, mine, attention, dupIds } = records;
  const { meta } = workspace;
  const { copied, setCopied } = inputs;
  const { phase: closePhase, steps: closeSteps, out: closeOut, error: closeErr } = app.closeAgent;
  const { SUBMITTER, APPROVER, POLICY, ME, approve, editExisting, startFix, openDetail } = app.act;
  const runClose = () => app.closeAgent.run(project, mine);

  async function copy(id: string, text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(id); } catch { setCopied(""); }
  }
  return (
    <Frame title="검토" side={meta.ws ? `${settings.role === "approver" ? "승인자" : "등록자"} ${SUBMITTER}` : `대표 ${APPROVER}`}>
      <Text type="supporting" color="secondary">{project}</Text>
      {closingOf(settings.closed, project) ? <Banner status="info" title="마감된 사업입니다" description={`${settings.org || "단체"}에서 ${closingOf(settings.closed, project)!.at.slice(0, 10)}에 마감했습니다. 기록을 올리거나 고칠 수 없습니다. 고치려면 결산보고서 화면에서 마감을 풀어야 합니다.`} data-testid="closed-note" /> : null}
      <Rows items={mine} onOpen={openDetail} dup={dupIds} who={!!meta.ws} />
      {toast ? <Banner status="success" title={toast} /> : null}
      {mine.some((e) => dupIds.has(e.id)) ? <Banner status="warning" title={`같은 영수증일 수 있는 기록 ${mine.filter((e) => dupIds.has(e.id)).length}건`} description="날짜와 금액이 같은 기록입니다. 목록에서 '중복 확인' 표시가 있는 건을 열어 확인해 주세요." data-testid="dup-review" /> : null}
      <GroupCard app={app} />
      <Card>
        <VStack gap={2}>
          <Heading level={2}>마감 전 체크 · 보완이 필요한 {attention.length}건</Heading>
          {attention.length === 0 ? <Note>모든 기록이 승인까지 끝났습니다.</Note> : (
            <List hasDividers edge="flush">
              {attention.map((e) => (
                <ListItem
                  key={e.id}
                  label={`${e.item} ${won(e.amount ?? 0)}`}
                  description={openItems(e).map((o) => o.text).join(" · ") + (meta.ws && e.submittedBy ? ` · 올린 사람 ${e.submittedBy}` : "")}
                  endContent={e.status === "pending_approval"
                    ? (approvalBlock(e, ME, POLICY) ? <Text type="supporting" color="secondary" data-testid="no-approve">{approvalBlock(e, ME, POLICY)}</Text> : <Button label="승인" size="sm" onClick={() => approve(e)} />)
                    : e.status === "draft"
                      ? <Button label="수정" size="sm" onClick={() => editExisting(e)} />
                      : <Button label="보완" size="sm" onClick={() => startFix(e)} />}
                />
              ))}
            </List>
          )}
        </VStack>
      </Card>
      <Card>
        <VStack gap={3}>
          <Heading level={2}>마감 점검 에이전트</Heading>
          {closePhase === "idle" ? <Note>기록을 모두 훑어, 보완이 필요한 건마다 보낼 요청 문안과 브리핑을 준비합니다. 메시지를 보내지는 않습니다.</Note> : null}
          {closeSteps.length > 0 || closePhase === "running" ? <Log items={closeSteps} running={closePhase === "running"} /> : null}
          {closeErr ? <Banner status="error" title={closeErr} /> : null}
          {closeOut ? <>
            <Card variant="muted" padding={3} data-testid="briefing"><Text>{closeOut.briefing}</Text></Card>
            {closeOut.requests.map((r) => (
              <VStack key={r.id} gap={1.5}>
                <Text weight="semibold">{r.item} {won(r.amount)} · 받는 사람 {r.to}</Text>
                <Card variant="muted" padding={3} data-testid="request"><Text className="req">{r.message}</Text></Card>
                <Button label={copied === r.id ? "복사했습니다" : "문안 복사"} size="sm" onClick={() => copy(r.id, r.message)} />
              </VStack>
            ))}
          </> : null}
          <Sub label={closePhase === "running" ? "점검하는 중…" : closeOut ? "다시 점검" : "마감 점검 맡기기"} isDisabled={closePhase === "running" || mine.length === 0} onClick={runClose} />
        </VStack>
      </Card>
      <Note>승인과 환급 결정은 담당자가 합니다. 열린영수증은 확인할 항목만 알려 드립니다.</Note>
      <VStack className="grow" />
      <Main label="결산보고서 보기" onClick={() => go("report")} />
      <Sub label="지출 목록으로" onClick={() => go("list")} />
    </Frame>
  );
}
