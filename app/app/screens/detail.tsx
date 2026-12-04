// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 지출 상세 화면. 기록 한 건의 내용, 서명, 증빙 사진, 함께 묶은 자료, 확인할 자료, 변경 이력을 보여 준다.
 * 승인할 수 있는 사람에게는 승인하거나 사유를 적어 되돌리는 카드가 나온다. 수정, 증빙 보완, 삭제로 이어진다.
 */
"use client";

import { useEffect } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { closingOf } from "@/lib/closing";
import { evidenceLabel } from "@/lib/csv";
import { photoKey, slotsOf } from "@/lib/photos";
import { won } from "@/lib/report";
import { approvalBlock, detachEvidence, evidenceMissing, openItems, returnExpense } from "@/lib/status";
import { PAYMENT_LABEL, STATUS_LABEL, type Expense } from "@/lib/types";
import { ReceiptGallery } from "../../receipts";
import type { App } from "./app";
import { DupBanner, Frame, Log, Main, Note, receiptItems, Sub } from "./parts";

/** 되돌린 사유와 관련해 Liner로 찾은 공개 지침. 지침의 내용을 전할 뿐이고, 이 단체에 적용되는지는 사람이 확인한다. */
function ReturnGrounds({ guidance }: { guidance: NonNullable<NonNullable<Expense["returned"]>["guidance"]> }) {
  if (!guidance.checklist.length) return <Note>사유와 관련된 공개 지침을 찾지 못했습니다. 사유는 그대로 전해집니다.</Note>;
  return (
    <List hasDividers edge="flush">
      {guidance.checklist.map((c, i) => {
        const src = guidance.sources.find((x) => x.url === c.sourceUrl);
        return (
          <ListItem key={i} data-testid="ground" align="start" label={<Text>{c.text}</Text>}
            description={src ? `${src.title} · ${src.hostname} · ${src.date ?? "날짜 미상"}` : undefined}
            endContent={<Button label="출처" size="sm" variant="ghost" href={c.sourceUrl} target="_blank" rel="noreferrer" />} />
        );
      })}
    </List>
  );
}

export function DetailScreen({ app }: { app: App }) {
  const { nav: { go, at }, notices: { err, toast, setErr, setToast }, records, workspace, inputs } = app;
  const { list, settings, persist } = records;
  const { audits } = app.ledger;
  const { meta, stampNow } = workspace;
  const { cur, setCur, confirmDelete, setConfirmDelete, confirmDetach, setConfirmDetach, returnReason, setReturnReason } = inputs;
  const { SUBMITTER, APPROVER, POLICY, ME, lockOf, approve, editExisting, startFix, startAttach, undo, offerUndo, undoLast } = app.act;
  const resetClose = app.closeAgent.reset;
  const { grounds, find: findGrounds } = app.returnAgent;

  /** 자료를 뗀다 ("떼기 확인"을 누른 뒤). 뗀 직후에는 알림 띠에서 되돌릴 수 있고, 그동안 원본 사진은 지우지 않는다. */
  function removeAttachment(e: Expense, attachmentId: string) {
    setConfirmDetach(null);
    if (lockOf(e.project)) return setToast(lockOf(e.project));
    const index = (e.evidence.extra ?? []).findIndex((a) => a.id === attachmentId);
    if (index < 0) return;
    const attachment = e.evidence.extra![index];
    const next = detachEvidence(e, attachmentId, SUBMITTER);
    persist(list.map((x) => (x.id === e.id ? next : x)));
    resetClose(); setCur(next); setToast("");
    offerUndo({ kind: "detach", expenseId: e.id, attachment, index, key: photoKey(e.id, attachmentId) });
  }
  /** 승인하는 사람이 사유를 적어 올린 사람에게 되돌린다. */
  function sendBack(e: Expense) {
    if (lockOf(e.project)) return setToast(lockOf(e.project));
    const block = approvalBlock(e, ME, POLICY);
    if (block) return setToast(`${block}.`);
    if (!returnReason.trim()) return setErr("되돌리는 사유를 적어 주세요. 올린 사람이 무엇을 고치면 되는지 알 수 있게요.");
    const back = returnExpense(e, APPROVER, returnReason, stampNow());
    persist(list.map((x) => (x.id === e.id ? back : x)));
    resetClose(); setReturnReason(""); setErr("");
    setToast(`${e.item} ${won(e.amount ?? 0)}을 되돌렸습니다. ${e.submittedBy || "올린 사람"} 님에게 사유가 전해집니다.`);
    // 되돌리기는 여기서 끝났다. 근거 찾기는 그 뒤의 일이라 실패해도 되돌린 것은 남는다.
    void findGrounds(back);
  }
  function removeExpense(e: Expense) {
    if (lockOf(e.project)) { setConfirmDelete(false); return setToast(lockOf(e.project)); }
    // 다른 기기에서 되살아나지 않도록 삭제 기록을 남긴다.
    workspace.bury([e.id]);
    persist(list.filter((x) => x.id !== e.id));
    // 목록의 알림 띠에서 되돌릴 수 있다. 띠가 떠 있는 동안에는 원본 사진을 지우지 않고, 띠가 사라질 때 지운다.
    resetClose(); go("list");
    offerUndo({ kind: "delete", expense: e, keys: [...new Set([e.id, ...slotsOf(e).map((s) => s.key)])] });
  }
  // 어느 기록인지는 주소가 정한다 (?view=detail&id=…).
  const shownId = at.view === "detail" ? at.id : cur.id;
  const e = list.find((x) => x.id === shownId) ?? cur;
  // 삭제·떼기 확인은 그 기록을 보는 동안만 열려 있다. 뒤로 가기로 닿은 다른 기록에 남아 있으면 안 된다.
  useEffect(() => { setConfirmDelete(false); setConfirmDetach(null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [shownId]);
  const detached = undo?.kind === "detach" && undo.expenseId === e.id ? undo : null;
  const rows: [string, string][] = [
    ["지출", `${e.date || "날짜 없음"} · ${e.item || "항목 미입력"} · ${won(e.amount ?? 0)}`],
    ["가맹점", e.merchant || "미입력"],
    ["목적", e.purpose || "미입력"],
    ["사업·행사", `${e.project || "미입력"}${e.budgetCategory ? ` · ${e.budgetCategory}` : ""}`],
    ["결제", `${e.paymentMethod ? PAYMENT_LABEL[e.paymentMethod] : "미입력"}${e.payer ? ` · ${e.payer}` : ""}${e.reimbursement === "needed" ? " · 환급 필요" : ""}`],
    ["증빙", evidenceLabel(e) + (e.evidence.reason ? ` · ${e.evidence.reason}` : "")],
    ["책임", `제출 ${e.submittedBy || "미기록"}${e.approvedBy ? ` · 승인 ${e.approvedBy} (${(e.approvedAt ?? "").slice(0, 10)})` : " · 승인 전"}`],
  ];
  const au = audits[e.id];
  const dev = (x?: { key: string; name: string }) => (x ? `${x.name || "이름 없음"} 기기 · 열쇠 ${x.key.slice(0, 8)}` : "");
  // 혼자 쓰는 기기는 한 기기에서 등록과 승인을 함께 하므로 승인 서명을 따지지 않는다.
  if (meta.ws && au?.approval?.ok) {
    rows.push(["올린 서명", dev(au.approval.submitter)], ["승인 서명", dev(au.approval.by)]);
    // 승인자 기기가 아닌 곳에서 승인했거나 올린 기기가 직접 승인했으면 그렇다고 적는다.
    if (au.approval.text !== "승인 서명을 확인했습니다") rows.push(["승인 방식", au.approval.text]);
  }
  else rows.push(["서명", !au ? "확인하는 중" : au.signed ? dev(au.signer) : "지금 내용에 서명한 기기가 없습니다"]);
  return (
    <Frame title="지출 상세" side={STATUS_LABEL[e.status]}>
      {toast ? <Banner status="success" title={toast} /> : null}
      {detached ? <Banner status="success" title={`${detached.attachment.label} 자료를 뗐습니다.`} endContent={<Button label="되돌리기" size="sm" onClick={undoLast} />} data-testid="undo-detach" /> : null}
      {closingOf(settings.closed, e.project) ? <Banner status="info" title="마감된 사업입니다" description={`${settings.org || "단체"}에서 ${closingOf(settings.closed, e.project)!.at.slice(0, 10)}에 마감했습니다. 기록을 올리거나 고칠 수 없습니다. 고치려면 결산보고서 화면에서 마감을 풀어야 합니다.`} data-testid="closed-note" /> : null}
      {e.summary ? <Text>{e.summary}</Text> : null}
      <Card padding={3} data-testid="detail">
        <List hasDividers edge="flush" density="compact">
          {rows.map(([k, v]) => <ListItem key={k} label={<Text color="secondary">{k}</Text>} endContent={<Text hasTabularNumbers>{v}</Text>} />)}
        </List>
      </Card>
      {openItems(e).map((o) => <Banner key={o.code} status="warning" title={`확인할 항목: ${o.text}`} />)}
      {e.returned && !e.confirmed ? (
        <Card data-testid="return-grounds">
          <VStack gap={2}>
            <Heading level={3}>사유와 관련된 공개 지침</Heading>
            {e.returned.guidance ? <ReturnGrounds guidance={e.returned.guidance} /> : null}
            {grounds.id === e.id && grounds.err ? <Banner status="error" title={grounds.err} /> : null}
            {grounds.id === e.id && (grounds.steps.length > 0 || grounds.phase === "running") ? <Log items={grounds.steps} running={grounds.phase === "running"} /> : null}
            {e.returned.guidance?.checklist.length ? <Note>공개된 지침의 내용을 옮긴 것입니다. 우리 단체에 적용되는지는 지원기관의 지침에서 확인해 주세요.</Note> : null}
            {!(grounds.id === e.id && grounds.phase === "running") && !e.returned.guidance?.checklist.length
              ? <Sub label={e.returned.guidance || (grounds.id === e.id && grounds.phase === "error") ? "근거 다시 찾기" : "근거 찾기"} onClick={() => findGrounds(e)} />
              : null}
          </VStack>
        </Card>
      ) : null}
      <DupBanner e={e} list={list} />
      {meta.ws && au?.approval && !au.approval.ok ? <Banner status="warning" title="승인 서명을 확인할 수 없습니다" description={`${au.approval.text}. 승인자가 자기 기기에서 다시 승인하면 해결됩니다.`} data-testid="approval-audit" /> : null}
      {receiptItems([e]).length ? <ReceiptGallery items={receiptItems([e])} /> : null}
      <Card data-testid="attachments">
        <VStack gap={2}>
          <Heading level={3}>함께 묶은 자료</Heading>
          <Note>거래명세서, 주문내역, 이체확인증처럼 이 지출과 한 거래인 자료를 붙입니다. 지출 건수와 금액은 늘지 않습니다.</Note>
          {e.evidence.extra?.length ? (
            <List hasDividers edge="flush" density="compact">
              {e.evidence.extra.map((a) => <ListItem key={a.id} label={<Text>{a.label}</Text>} endContent={<Button label="떼기" tooltip={`${a.label} 떼기`} size="sm" variant="ghost" onClick={() => { if (lockOf(e.project)) return setToast(lockOf(e.project)); setConfirmDelete(false); setConfirmDetach(a.id); }} />} />)}
            </List>
          ) : null}
          {(() => {
            const asked = e.evidence.extra?.find((a) => a.id === confirmDetach);
            return asked ? (
              <VStack gap={2} data-testid="confirm-detach">
                <Banner status="warning" title={`${asked.label} 자료를 뗄까요?`} description="떼면 이 지출의 증빙에서 빠집니다. 승인된 기록이면 떼면 승인이 풀립니다. 뗀 직후에는 되돌릴 수 있습니다." />
                <HStack gap={2}><Button label="떼기 확인" variant="destructive" width="100%" onClick={() => removeAttachment(e, asked.id)} /><Sub label="취소" onClick={() => setConfirmDetach(null)} /></HStack>
              </VStack>
            ) : null;
          })()}
          <Sub label="자료 붙이기" onClick={() => startAttach(e)} />
        </VStack>
      </Card>
      {e.guidance?.checklist.length ? (
        <Card>
          <VStack gap={2}>
            <Heading level={3}>확인할 자료</Heading>
            <List hasDividers edge="flush">
              {e.guidance.checklist.map((c, i) => (
                <ListItem key={i} align="start" label={<Text>{c.text}</Text>} endContent={<Button label="출처" size="sm" variant="ghost" href={c.sourceUrl} target="_blank" rel="noreferrer" />} />
              ))}
            </List>
          </VStack>
        </Card>
      ) : null}
      {e.log?.length ? (
        <Card data-testid="history">
          <VStack gap={2}>
            <Heading level={3}>변경 이력</Heading>
            <List hasDividers edge="flush" density="compact">
              {e.log.map((l, i) => <ListItem key={i} align="start" label={<Text>{l.text}</Text>} description={`${l.at.slice(0, 16).replace("T", " ")} · ${l.by || "이름 없음"}`} />)}
            </List>
          </VStack>
        </Card>
      ) : null}
      <VStack className="grow" />
      {e.status === "pending_approval" && !approvalBlock(e, ME, POLICY) ? (
        <Card data-testid="decide">
          <VStack gap={2}>
            <Heading level={3}>승인하거나 되돌리기</Heading>
            <Note>고칠 곳이 있으면 사유를 적어 되돌리세요. 기록은 지워지지 않고 초안으로 돌아가며, 올린 사람에게 사유가 보입니다.</Note>
            {err ? <Banner status="error" title={err} /> : null}
            <TextInput id="return-reason" label="되돌리는 사유" value={returnReason} placeholder="예: 참석자 명단을 함께 붙여 주세요" onChange={setReturnReason} />
            <HStack gap={2}>
              <Main label="승인" onClick={() => approve(e)} />
              <Sub label="되돌리기" onClick={() => sendBack(e)} />
            </HStack>
          </VStack>
        </Card>
      ) : null}
      <Main label="수정" onClick={() => editExisting(e)} />
      {evidenceMissing(e) ? <Sub label="증빙 보완" onClick={() => startFix(e)} /> : null}
      {confirmDelete
        ? <HStack gap={2}><Button label="삭제 확인" variant="destructive" width="100%" onClick={() => removeExpense(e)} /><Sub label="취소" onClick={() => setConfirmDelete(false)} /></HStack>
        : <Sub label="삭제" onClick={() => { setConfirmDetach(null); setConfirmDelete(true); }} />}
      <Sub label="지출 목록으로" onClick={() => go("list")} />
      {e.status === "done" ? <Note>완료된 기록을 수정하거나 자료를 붙이고 떼면 다시 승인받아야 합니다.</Note> : null}
    </Frame>
  );
}
