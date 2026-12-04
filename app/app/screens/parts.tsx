// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 화면들이 함께 쓰는 부품 (Astryx 부품의 조합).
 *
 *   Frame 화면 틀(제목 줄과 본문)   Main·Sub 큰 단추와 버금 단추   Stat 숫자 한 칸   Rows 지출 줄 목록
 *   Log 에이전트가 한 일   Note 작은 안내 글   MaskBoard 사진 위에 가림 상자를 그리는 판
 *   StaleBanner 예전 화면 안내   DupBanner 같은 영수증 경고   GroupCard 같은 거래 찾기 카드
 *   receiptItems 등록자·승인자가 보는 증빙 사진 목록
 */
"use client";

import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { VStack } from "@astryxdesign/core/VStack";
import { useRef, useState } from "react";
import type { Box } from "@/lib/mask";
import { reportPhotos, won } from "@/lib/report";
import { findDuplicates } from "@/lib/status";
import { PAYMENT_LABEL, STATUS_LABEL, type Expense, type Status } from "@/lib/types";
import { LegalLinks } from "../../legal";
import { deviceOriginals } from "../state/device";
import type { Fresh } from "../state/use-fresh";
import type { AgentStep } from "../state/types";
import type { App } from "./app";

export const STATUS_COLOR: Record<Status, "green" | "orange" | "purple" | "gray"> = { done: "green", needs_evidence: "orange", pending_approval: "purple", draft: "gray" };

export const md = (d: string) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : "날짜 없음");

export function Frame({ title, side, wide, children }: { title: string; side?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <VStack as="main" className="app" gap={0} maxWidth={wide ? 900 : 480}>
      <HStack as="header" className="app-bar" justify="between" align="center" paddingInline={4} paddingBlock={3} gap={2}>
        <Heading level={1}>{title}</Heading>
        {side ? <Text type="supporting" color="secondary">{side}</Text> : null}
      </HStack>
      <VStack gap={4} padding={4} className="grow">{children}</VStack>
      <LegalLinks />
    </VStack>
  );
}

export function Main({ label, onClick, isDisabled }: { label: string; onClick: () => void; isDisabled?: boolean }) {
  return <Button label={label} variant="primary" size="lg" width="100%" onClick={onClick} isDisabled={isDisabled} />;
}
export function Sub({ label, onClick, isDisabled }: { label: string; onClick: () => void; isDisabled?: boolean }) {
  return <Button label={label} variant="secondary" width="100%" onClick={onClick} isDisabled={isDisabled} />;
}
export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card padding={3} width="100%">
      <VStack gap={0.5}>
        <Text type="supporting" color="secondary">{label}</Text>
        <Text size="lg" weight="semibold" hasTabularNumbers>{value}</Text>
      </VStack>
    </Card>
  );
}
/** who를 주면(단체 공간) 줄마다 올린 사람을 함께 보여 준다. 여럿이 올린 지출이 섞여 있기 때문이다. */
export function Rows({ items, onOpen, dup, who }: { items: Expense[]; onOpen?: (e: Expense) => void; dup?: Set<string>; who?: boolean }) {
  return (
    <List hasDividers edge="flush">
      {items.map((e) => (
        <ListItem
          key={e.id}
          onClick={onOpen ? () => onOpen(e) : undefined}
          label={e.item || "항목 미입력"}
          description={`${md(e.date)} · ${e.paymentMethod ? PAYMENT_LABEL[e.paymentMethod] : "결제 미입력"}${(e.amount ?? 0) < 0 ? " · 환불" : ""}${who && e.submittedBy ? ` · ${e.submittedBy}` : ""}${dup?.has(e.id) ? " · 중복 확인" : ""}`}
          endContent={
            <HStack gap={2} align="center">
              <Text hasTabularNumbers>{won(e.amount ?? 0)}</Text>
              <Token label={STATUS_LABEL[e.status]} color={STATUS_COLOR[e.status]} size="sm" />
            </HStack>
          }
        />
      ))}
    </List>
  );
}
export function Log({ items, running }: { items: AgentStep[]; running: boolean }) {
  return (
    <ol className="log" aria-live="polite" aria-label="에이전트가 한 일">
      {items.map((s, i) => (
        <li key={i}>
          <Text weight="medium">{s.label}</Text>
          {s.detail ? <Text type="supporting" color="secondary">{s.detail}</Text> : null}
        </li>
      ))}
      {running ? <li className="run"><Text color="secondary">다음 할 일을 정하는 중…</Text></li> : null}
    </ol>
  );
}
export function Note({ children }: { children: React.ReactNode }) {
  return <Text type="supporting" color="secondary" display="block">{children}</Text>;
}

/** 사진 위에 가림 상자를 그리는 판. 끌어서 그린 상자가 충분히 크면 onAdd로 알린다. 영수증 가리기, 자료 붙이기, 여러 장 올리기가 함께 쓴다. */
export function MaskBoard({ src, boxes, onAdd }: { src: string; boxes: Box[]; onAdd: (b: Box) => void }) {
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [dragBox, setDragBox] = useState<Box | null>(null);
  const pos = (ev: React.PointerEvent<HTMLDivElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)) };
  };
  const boxOf = (a: { x: number; y: number }, b: { x: number; y: number }): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  return (
    <div className="maskwrap" aria-label="영수증 미리보기. 끌어서 가릴 영역을 그립니다."
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = pos(e); }}
      onPointerMove={(e) => { if (drag.current) setDragBox(boxOf(drag.current, pos(e))); }}
      onPointerUp={(e) => { if (drag.current) { const b = boxOf(drag.current, pos(e)); if (b.w > 0.02 && b.h > 0.01) onAdd(b); } drag.current = null; setDragBox(null); }}>
      <img src={src} alt="영수증" />
      {[...boxes, ...(dragBox ? [dragBox] : [])].map((b, i) => <i key={i} style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }} />)}
    </div>
  );
}

/** 서버에는 새 화면이 있는데 이 브라우저가 예전 화면을 보여 주고 있을 때의 안내. 아니면 아무것도 그리지 않는다. */
export function StaleBanner({ fresh }: { fresh: Fresh }) {
  return fresh.stale ? (
    <VStack gap={2} data-testid="stale-screen">
      <Banner status="warning" title="예전 화면이 떠 있습니다" description="새 버전이 나왔는데 이 브라우저가 예전 화면을 보여 주고 있습니다. 그대로 쓰면 다른 사람과 기록이 제대로 맞지 않을 수 있습니다. 기록은 이 기기에 그대로 있습니다." />
      <Sub label="새 화면으로 다시 열기" onClick={fresh.reload} />
    </VStack>
  ) : null;
}

/** 날짜와 금액이 같은 기록이 이미 있으면 경고한다. */
export function DupBanner({ e, list }: { e: Expense; list: Expense[] }) {
  const dupLine = findDuplicates(e, list).map((x) => `${md(x.date)} ${x.item || "항목 미입력"} ${won(x.amount ?? 0)}${x.submittedBy ? ` (${x.submittedBy})` : ""}`).join(", ");
  return findDuplicates(e, list).length
    ? <Banner status="warning" title="같은 영수증일 수 있습니다" description={`날짜와 금액이 같은 기록이 이미 있습니다: ${dupLine}. 같은 지출이면 한 건만 남겨 주세요.`} data-testid="dup-warning" />
    : null;
}

/** 등록자·승인자가 보는 증빙 사진: 가린 사진과, 있으면 원본. 한 지출의 영수증과 함께 묶은 자료가 차례로 나온다. */
export const receiptItems = (items: Expense[]) =>
  items.flatMap((e) => reportPhotos([e], e.project)).map((p) => ({
    id: p.key,
    caption: `${p.caption} · ${p.label}`,
    masked: p.image,
    loadOriginal: p.original ? () => deviceOriginals.get(p.key) : undefined,
  }));

/** 묶음 제안 카드. 여러 장 올리기 화면과 검토 화면이 함께 쓴다. */
export function GroupCard({ app }: { app: App }) {
  const { list } = app.records;
  const { phase: groupPhase, steps: groupSteps, groups, note: groupNote } = app.groupAgent;
  const { acceptGroup, runGroup } = app.act;
  const docLine = (id: string) => {
    const e = list.find((x) => x.id === id);
    return e ? `${md(e.date)} · ${e.evidence.docType || "서류"} · ${e.item || "항목 미입력"} · ${won(e.amount ?? 0)}` : "지워진 기록";
  };
  return (
    <Card data-testid="group-card">
      <VStack gap={3}>
        <Heading level={2}>같은 거래 찾기</Heading>
        {groupPhase === "idle" ? <Note>카드영수증, 거래명세서, 주문 화면 캡처처럼 한 번 쓴 돈의 서류가 따로 올라와 있으면, 에이전트가 찾아 한 건으로 합치자고 제안합니다. 합치는 것은 직접 누를 때만 됩니다.</Note> : null}
        {groupSteps.length > 0 || groupPhase === "running" ? <Log items={groupSteps} running={groupPhase === "running"} /> : null}
        {groupNote ? (groupPhase === "error" ? <Banner status="error" title={groupNote} /> : <Note>{groupNote}</Note>) : null}
        {groups.map((g) => (
          <Card key={g.ids.join("+")} variant="muted" padding={3} data-testid="group">
            <VStack gap={2}>
              <Text weight="semibold">한 거래로 보이는 서류 {g.ids.length}장</Text>
              <List hasDividers edge="flush" density="compact">
                {g.ids.map((id) => <ListItem key={id} label={<Text hasTabularNumbers>{docLine(id)}</Text>} endContent={id === g.mainId ? <Token label="남길 기록" color="green" size="sm" /> : undefined} />)}
              </List>
              <Text>{g.reason}</Text>
              {g.mismatch ? <Banner status="warning" title="확인할 점" description={g.mismatch} /> : null}
              <Note>합치면 "남길 기록" 한 건만 남고, 나머지 서류는 그 기록의 자료로 붙습니다. 금액은 더하지 않습니다.</Note>
              <HStack gap={2}>
                <Main label="한 건으로 합치기" onClick={() => acceptGroup(g)} />
                <Sub label="따로 두기" onClick={() => app.groupAgent.drop(g)} />
              </HStack>
            </VStack>
          </Card>
        ))}
        {groupPhase !== "running" ? <Sub label={groupPhase === "idle" ? "같은 거래 찾기" : "다시 찾기"} onClick={() => runGroup()} /> : null}
      </VStack>
    </Card>
  );
}
