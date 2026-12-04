// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 결산보고서 화면. 지금 보는 사업의 보고서 본문, 영수증, 변조 확인용 지문을 보여 주고,
 * 사업 마감과 마감 풀기, CSV·보고서 내려받기, 보고서 공유 링크 만들기, 인쇄를 한다.
 */
"use client";

import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { List, ListItem } from "@astryxdesign/core/List";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { changedAfterClose, closeBlock, closedBy, closeProject, closingOf, isClosed, reopenProject, unfinished } from "@/lib/closing";
import { toCsv } from "@/lib/csv";
import { recordsFingerprint, shortPrint, summarize } from "@/lib/ledger";
import { buildReport, reportPhotos, reportToHtml } from "@/lib/report";
import { buildShare, encodeShare, LONG_LINK } from "@/lib/share";
import { ReceiptGallery } from "../../receipts";
import { ReportBody } from "../../report-view";
import { download } from "../state/photo";
import type { App } from "./app";
import { Frame, Main, Note, receiptItems, Sub } from "./parts";

export function ReportScreen({ app }: { app: App }) {
  const { nav: { go }, notices: { toast, setToast }, records, ledger, workspace, inputs } = app;
  const { list, settings, project, mine, keep } = records;
  const { summary: ledSum, reportPrint } = ledger;
  const { meta, viewerLink, stampNow, sync: doSync } = workspace;
  const { confirmClosing, setConfirmClosing, share, setShare } = inputs;
  const { APPROVER, POLICY, ME } = app.act;
  const resetClose = app.closeAgent.reset;

  /** 이 사업을 마감하거나 마감을 푼다. 승인할 수 있는 사람만 한다. */
  function setClosing(close: boolean) {
    const block = closeBlock(ME, POLICY);
    if (block) return setToast(`${block}.`);
    const st = records.latest().settings;
    keep({ ...st, closed: close ? closeProject(st.closed, project, APPROVER, stampNow()) : reopenProject(st.closed, project, APPROVER, stampNow()) });
    setConfirmClosing(false); resetClose();
    setToast(close ? `${project} 사업을 마감했습니다. 이제 이 사업의 기록은 올리거나 고칠 수 없습니다.` : `${project} 사업의 마감을 풀었습니다. 다시 기록을 올리고 고칠 수 있습니다.`);
    if (workspace.latest().ws) void doSync(undefined, true);
  }
  async function makeShareLink() {
    const r = buildReport(list, project, undefined, settings.budgets[project], closedBy(settings.closed, project, settings.org));
    const proof = { fingerprint: await recordsFingerprint(mine), ledger: await summarize(ledger.latest().ledger) };
    const code = await encodeShare({ ...buildShare(r, settings.org, { includeRows: share.rows === "rows", showNames: share.names === "show" }), proof });
    const link = `${window.location.origin}/r#${code}`;
    setShare((sh) => ({ ...sh, link, note: link.length > LONG_LINK ? "링크가 길어 일부 메신저에서 잘릴 수 있습니다. '요약만'으로 줄이거나 보고서 파일을 보내 주세요." : "" }));
  }
  async function copyShare() {
    try { await navigator.clipboard.writeText(share.link); setShare((sh) => ({ ...sh, note: "링크를 복사했습니다." })); }
    catch { setShare((sh) => ({ ...sh, note: "복사하지 못했습니다. 아래 링크를 길게 눌러 직접 복사해 주세요." })); }
  }
  async function nativeShare() {
    try { await navigator.share({ title: `${project} 결산보고서 초안`, text: `${settings.org} ${project} 결산보고서 초안입니다.`, url: share.link }); }
    catch { /* 사용자가 닫았거나 지원하지 않는 기기 */ }
  }
  const r = buildReport(list, project, undefined, settings.budgets[project], closedBy(settings.closed, project, settings.org));
  return (
    <Frame title={`${project} 결산보고서${isClosed(settings.closed, project) ? " (마감)" : " 초안"}`} side={`지출 기간 ${r.period}`} wide>
      {toast ? <VStack className="noprint"><Banner status="success" title={toast} /></VStack> : null}
      {r.openItems.length > 0 ? <VStack className="noprint"><Banner status="warning" title={`확인할 항목이 ${r.openItems.length}건 남아 있습니다.`} description="그대로 내보낼 수 있지만 보고서에 표시됩니다." /></VStack> : null}
      <ReportBody r={r} />
      <Heading level={2}>8. 영수증</Heading>
      <Note>가린 사진은 AI와 후원자에게 보이는 사진입니다. 원본은 등록자와 승인자만 볼 수 있습니다. 내려받는 보고서 파일에는 가린 사진이 함께 들어갑니다.</Note>
      <ReceiptGallery key={project} items={receiptItems(mine)} />
      <Heading level={2}>9. 변조 확인용 지문</Heading>
      <Card padding={3} data-testid="proof">
        <List hasDividers edge="flush" density="compact">
          <ListItem label={<Text color="secondary">보고서 지문</Text>} endContent={<Text id="report-print" hasTabularNumbers weight="semibold">{reportPrint ? shortPrint(reportPrint) : "계산하는 중"}</Text>} />
          <ListItem label={<Text color="secondary">원장 지문</Text>} endContent={<Text hasTabularNumbers>{ledSum ? shortPrint(ledSum.head) : "계산하는 중"}</Text>} />
          <ListItem label={<Text color="secondary">서명</Text>} endContent={<Text>{ledSum ? `${ledSum.entries}줄 · 기기 ${ledSum.devices}대` : ""}</Text>} />
        </List>
      </Card>
      <Note>보고서 지문은 이 사업의 기록이 하나라도 바뀌면 달라집니다. 보고서를 보낼 때 지문을 함께 알려 두면, 받은 분이 나중에 같은 지문인지 견줘 볼 수 있습니다.</Note>
      <VStack className="noprint">
        <Card data-testid="closing">
          <VStack gap={3}>
            <Heading level={2}>사업 마감</Heading>
            {closingOf(settings.closed, project) ? <>
              <Banner status="success" title="마감된 사업입니다" description={`${settings.org || "단체"}에서 ${closingOf(settings.closed, project)!.at.slice(0, 10)}에 마감했습니다. 이 사업의 기록은 올리거나 고치거나 지울 수 없습니다.`} />
              <Note>마감 처리: {closingOf(settings.closed, project)!.by || "이름 없음"} · {new Date(closingOf(settings.closed, project)!.at).toLocaleString("ko-KR")}. 이 줄은 단체 구성원에게만 보이고, 보고서와 후원자용 보기에는 단체 이름으로 나갑니다.</Note>
              {changedAfterClose(list, settings.closed, project).length ? <Banner status="warning" title={`마감 뒤에 바뀐 기록 ${changedAfterClose(list, settings.closed, project).length}건`} description={`마감을 모르던 다른 기기에서 고친 것이 들어왔습니다: ${changedAfterClose(list, settings.closed, project).slice(0, 5).map((e) => e.item || "항목 미입력").join(", ")}. 기록의 변경 이력을 확인해 주세요.`} data-testid="changed-after-close" /> : null}
              {closeBlock(ME, POLICY) ? <Note>{closeBlock(ME, POLICY)}. 마감을 풀려면 승인자에게 요청하세요.</Note>
                : confirmClosing
                  ? <HStack gap={2}><Button label="마감 풀기 확인" variant="destructive" width="100%" onClick={() => setClosing(false)} /><Sub label="취소" onClick={() => setConfirmClosing(false)} /></HStack>
                  : <Button label="마감 풀기" variant="ghost" onClick={() => setConfirmClosing(true)} />}
              {confirmClosing ? <Note>마감을 풀면 이 사업의 기록을 다시 올리고 고칠 수 있습니다. 누가 언제 풀었는지 남습니다.</Note> : null}
            </> : <>
              <Note>결산이 끝났으면 사업을 마감하세요. 마감하면 이 사업의 기록을 더 올리거나 고치거나 지울 수 없어, 보고한 뒤에 내용이 바뀌는 일을 막습니다. 필요하면 다시 풀 수 있습니다.</Note>
              {closeBlock(ME, POLICY) ? <Note>{closeBlock(ME, POLICY)}.</Note>
                : confirmClosing ? <>
                  {unfinished(list, project) ? <Banner status="warning" title={`아직 끝나지 않은 기록이 ${unfinished(list, project)}건 있습니다`} description="초안, 증빙 보완, 승인 대기 상태인 기록입니다. 그대로 마감하면 이 상태로 잠깁니다." data-testid="unfinished" /> : null}
                  <HStack gap={2}><Main label="마감 확인" onClick={() => setClosing(true)} /><Sub label="취소" onClick={() => setConfirmClosing(false)} /></HStack>
                </> : <Sub label="이 사업 마감하기" onClick={() => setConfirmClosing(true)} />}
            </>}
          </VStack>
        </Card>
      </VStack>
      <HStack gap={2} className="noprint">
        <Main label="CSV 내려받기" onClick={() => download(`${project}_지출내역.csv`, toCsv(mine), "text/csv;charset=utf-8")} />
        <Sub label="보고서 내려받기" onClick={() => download(`${project}_결산보고서${r.closed ? "" : "_초안"}.html`, reportToHtml(r, reportPhotos(list, project)), "text/html;charset=utf-8")} />
      </HStack>
      <VStack className="noprint">
        <Card>
          <VStack gap={3}>
            <Heading level={2}>보고서 공유</Heading>
            <Note>보고서 내용을 링크에 담아 보냅니다. 서버에 저장하지 않으며, 링크를 가진 사람은 누구나 볼 수 있습니다. 이 링크에는 영수증 사진이 들어가지 않습니다. 후원자에게 가린 영수증까지 보여 주려면 설정의 단체 공간에서 후원자용 보기 링크를 만드세요.</Note>
            <SegmentedControl label="공유 범위" layout="fill" value={share.rows} onChange={(v) => setShare((sh) => ({ ...sh, rows: v, link: "", note: "" }))}>
              <SegmentedControlItem value="rows" label="지출 내역 포함" />
              <SegmentedControlItem value="summary" label="요약만" />
            </SegmentedControl>
            <SegmentedControl label="이름 표시" layout="fill" value={share.names} onChange={(v) => setShare((sh) => ({ ...sh, names: v, link: "", note: "" }))}>
              <SegmentedControlItem value="hide" label="이름 가림" />
              <SegmentedControlItem value="show" label="이름 표시" />
            </SegmentedControl>
            <Sub label="공유 링크 만들기" isDisabled={r.count === 0} onClick={makeShareLink} />
            {share.link ? <>
              <TextInput id="share-link" label="공유 링크" isReadOnly value={share.link} onChange={() => {}} />
              <HStack gap={2}>
                <Main label="링크 복사" onClick={copyShare} />
                {typeof navigator !== "undefined" && "share" in navigator ? <Sub label="공유하기" onClick={nativeShare} /> : null}
                <Button label="열어 보기" width="100%" href={share.link} target="_blank" rel="noreferrer" />
              </HStack>
            </> : null}
            {share.note ? <Note>{share.note}</Note> : null}
            {meta.ws && settings.sponsorView && viewerLink ? <>
              <TextInput id="report-viewer-link" label="영수증 사진까지 보이는 링크 (후원자용 보기)" isReadOnly value={viewerLink} onChange={() => {}}
                description="결산보고서와 가린 영수증·거래명세서 사진을 함께 보여 줍니다. 원본과 이름은 보이지 않습니다." />
              <Sub label="후원자용 링크 복사" onClick={() => { navigator.clipboard?.writeText(viewerLink).then(() => setShare((sh) => ({ ...sh, note: "후원자용 보기 링크를 복사했습니다." })), () => {}); }} />
            </> : null}
          </VStack>
        </Card>
      </VStack>
      <HStack gap={2} className="noprint">
        <Sub label="인쇄" onClick={() => window.print()} />
        <Sub label="검토 목록으로" onClick={() => go("review")} />
        <Sub label="지출 목록으로" onClick={() => go("list")} />
      </HStack>
    </Frame>
  );
}
