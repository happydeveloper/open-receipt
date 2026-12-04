// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 지출 목록 화면. 지금 보는 사업의 지출을 줄로 보여 주고, 찾기와 상태 거르기, 다른 사업·다른 공간의 기록 안내,
 * 백업 권고, 단체 공간 동기화 상태를 함께 보인다. 지출 추가, 여러 장 올리기, 검토, 결산보고서, 설정으로 이어진다.
 */
"use client";

import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HStack } from "@astryxdesign/core/HStack";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { useMemo } from "react";
import { closingOf, isClosed } from "@/lib/closing";
import { totalAmount } from "@/lib/csv";
import { won } from "@/lib/report";
import { filterExpenses, isFiltering, NO_FILTER, type ListFilter } from "@/lib/search";
import { backupAdvice } from "@/lib/settings";
import { confirmExpense, findDuplicates, missingFields } from "@/lib/status";
import { STATUS_LABEL, type Expense, type Status } from "@/lib/types";
import { draftLine } from "./actions";
import type { App } from "./app";
import { Frame, Main, Note, Rows, StaleBanner, Stat, Sub } from "./parts";

// 목록을 상태로 거르는 선택지. 상태 이름표와 글자가 겹치지 않게 "만"을 붙인다.
const STATUS_FILTERS = [{ value: "all", label: "상태: 전체" }, ...(Object.keys(STATUS_LABEL) as Status[]).map((s) => ({ value: s, label: `${STATUS_LABEL[s]}만` }))];

export function ListScreen({ app }: { app: App }) {
  const { nav: { go }, notices: { toast, setErr, setToast }, records, workspace, spaces, inputs } = app;
  const { list, settings, project, setProject, persist, projects, mine, attention, elsewhere, dupIds, lastBackupAt } = records;
  const { meta, syncing, note: syncNote, syncCount, sync: doSync } = workspace;
  const { rows: spaceRows, active: activeSlot } = spaces;
  const { filter, setFilter, setConfirmClosing, setBulkMask } = inputs;
  const { SUBMITTER, lockOf, startAdd, openDetail, loadDemo, exportBackup, undo, undoLast, resumeUnsaved, discardUnsaved, prefillHeld } = app.act;
  const kept = app.unsaved.kept;
  const resetClose = app.closeAgent.reset;
  const resetGroup = app.groupAgent.reset;
  const shown = useMemo(() => filterExpenses(mine, filter), [mine, filter]);

  /** 필수 정보가 다 채워진 초안을 한꺼번에 확정한다. */
  function confirmDrafts() {
    if (lockOf(project)) return setToast(lockOf(project));
    const ready = mine.filter((e) => e.status === "draft" && !e.confirmed && missingFields(e).length === 0);
    if (!ready.length) return;
    // 같은 영수증일 수 있는 초안은 남겨 두고 사람이 하나씩 확인하게 한다.
    // 초안끼리 겹치면 먼저 것만 확정한다.
    const kept: Expense[] = list.filter((e) => e.confirmed);
    const ids = new Set<string>();
    for (const e of ready) {
      if (findDuplicates(e, kept).length) continue;
      ids.add(e.id); kept.push(e);
    }
    const held = ready.length - ids.size;
    if (ids.size) persist(list.map((e) => (ids.has(e.id) ? confirmExpense(e, SUBMITTER) : e)));
    resetClose();
    setToast(`${ids.size}건을 확정했습니다.${ids.size ? " 승인자 확인을 기다립니다." : ""}${held ? ` ${held}건은 같은 영수증일 수 있어 초안으로 남겼습니다. 열어서 확인해 주세요.` : ""}`);
  }
  const draftsReady = mine.filter((e) => e.status === "draft" && !e.confirmed && missingFields(e).length === 0).length;
  return (
    <Frame title="열린영수증" side={`${settings.org ? settings.org + " · " : ""}${SUBMITTER}`}>
      {list.length === 0 && !settings.onboarded ? (
        <EmptyState
          title="아직 기록이 없습니다"
          description="영수증만 올리면 에이전트가 기록을 채우고, 모르는 것만 여쭙니다."
          isCompact
          actions={<>
            <Button label="+ 첫 지출 추가" variant="primary" onClick={startAdd} />
            <Button label="데모 데이터 불러오기" onClick={loadDemo} />
          </>}
        />
      ) : (
        <>
          {kept ? (
            <VStack gap={2} data-testid="unsaved">
              <Banner status="info" title="작성하던 지출이 있습니다." description={`${draftLine(kept)}${prefillHeld ? " · 링크로 받은 내용은 이것을 이어 쓰거나 버린 뒤에 열립니다." : ""}`} />
              <HStack gap={2}>
                <Button label="이어서 쓰기" variant="primary" width="100%" onClick={resumeUnsaved} />
                <Button label="버리기" variant="secondary" width="100%" onClick={discardUnsaved} />
              </HStack>
            </VStack>
          ) : null}
          <Selector id="project" label="사업·행사" options={projects.map((p) => ({ value: p, label: isClosed(settings.closed, p) ? `${p} (마감)` : p }))} value={project} onChange={(v) => { if (v) { setProject(v); resetClose(); setConfirmClosing(false); } }} />
          {closingOf(settings.closed, project) ? <Banner status="info" title="마감된 사업입니다" description={`${settings.org || "단체"}에서 ${closingOf(settings.closed, project)!.at.slice(0, 10)}에 마감했습니다. 기록을 올리거나 고칠 수 없습니다. 고치려면 결산보고서 화면에서 마감을 풀어야 합니다.`} data-testid="closed-note" /> : null}
          <HStack gap={2}>
            <Stat label="지출" value={`${mine.length}건`} />
            <Stat label="합계" value={won(totalAmount(mine))} />
            <Stat label="보완" value={`${attention.length}건`} />
          </HStack>
          {spaceRows.length > 1 ? (
            <HStack gap={2} align="center" justify="between" data-testid="space-now">
              <Text type="supporting" color="secondary">{`지금 공간: ${settings.org || "이름 없는 공간"} · 다른 공간 ${spaceRows.length - 1}개에 기록 ${spaceRows.filter((x) => x.slot !== activeSlot()).reduce((n, x) => n + x.count, 0)}건`}</Text>
              <Button label="공간 바꾸기" size="sm" variant="ghost" onClick={() => { setErr(""); go("settings"); }} />
            </HStack>
          ) : null}
          {elsewhere.length ? (
            <VStack gap={1} data-testid="other-projects">
              <Text type="supporting" color="secondary">다른 사업·행사의 기록</Text>
              <HStack gap={1.5} wrap="wrap">
                {elsewhere.map(([p, n]) => <Button key={p} label={`${p} ${n}건`} size="sm" variant="secondary" onClick={() => { setProject(p); resetClose(); setConfirmClosing(false); setFilter(NO_FILTER); }} />)}
              </HStack>
            </VStack>
          ) : null}
          {mine.length > 0 ? (
            <HStack gap={2} align="end">
              <VStack width="100%"><TextInput id="search" label="찾기" value={filter.q} placeholder="항목, 가게, 금액, 사람" onChange={(v) => setFilter((f) => ({ ...f, q: v }))} /></VStack>
              <Selector id="filter-status" label="상태" options={STATUS_FILTERS} value={filter.status} onChange={(v) => setFilter((f) => ({ ...f, status: (v || "all") as ListFilter["status"] }))} />
            </HStack>
          ) : null}
          {isFiltering(filter) ? (
            <HStack gap={2} align="center" justify="between" data-testid="filter-result">
              <Text type="supporting" color="secondary" hasTabularNumbers>{`찾은 ${shown.length}건 · ${won(totalAmount(shown))} (전체 ${mine.length}건)`}</Text>
              <Button label="모두 보기" size="sm" variant="ghost" onClick={() => setFilter(NO_FILTER)} />
            </HStack>
          ) : null}
          {mine.length === 0 ? <Note>이 사업에는 아직 기록이 없습니다.</Note> : shown.length === 0 ? <Note>찾는 기록이 없습니다.</Note> : <Rows items={shown} onOpen={openDetail} dup={dupIds} who={!!meta.ws} />}
          {toast ? <Banner status="info" title={toast} /> : null}
          {undo?.kind === "delete" ? (
            <Banner status="info" title={`${undo.expense.item || "기록"} 건을 삭제했습니다.`} endContent={<Button label="되돌리기" size="sm" onClick={undoLast} />} data-testid="undo" />
          ) : null}
          {undo?.kind === "replace" ? (
            <VStack gap={2} data-testid="restored">
              <Banner status="info" title={undo.title} description={`바꾸기 전 기록 ${undo.count}건은 설정의 백업에서 되돌릴 수 있습니다.`} />
              <Sub label="되돌리기" onClick={undoLast} />
            </VStack>
          ) : null}
          <StaleBanner fresh={app.fresh} />
          {!meta.ws && backupAdvice(list, lastBackupAt) ? (
            <VStack gap={2} data-testid="backup-advice">
              <Banner status="warning" title="백업해 두세요" description={backupAdvice(list, lastBackupAt)} />
              <Sub label="지금 백업 파일 내려받기" onClick={exportBackup} />
            </VStack>
          ) : null}
          {meta.ws ? (
            <HStack gap={2} align="center" justify="between" data-testid="sync-status" data-sync-count={syncCount}>
              <Text type="supporting" color="secondary">{syncing ? "단체 공간과 맞추는 중…" : syncNote || (meta.syncedAt ? `단체 공간 · ${new Date(meta.syncedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })} 동기화` : "단체 공간 연결됨")}</Text>
              <Button label="동기화" size="sm" variant="ghost" isDisabled={syncing} onClick={() => doSync()} />
            </HStack>
          ) : null}
          <VStack className="grow" />
          {draftsReady > 0 ? <Sub label={`초안 ${draftsReady}건 한꺼번에 확정`} onClick={confirmDrafts} /> : null}
          <Main label="+ 지출 추가" onClick={startAdd} />
          <Sub label="영수증 여러 장 올리기" onClick={() => { setErr(""); setBulkMask(null); resetGroup(); go("bulk"); }} />
          <HStack gap={2}>
            <Sub label="검토 목록" onClick={() => go("review")} />
            <Sub label="결산보고서" onClick={() => go("report")} />
          </HStack>
          <Button label="설정" variant="ghost" onClick={() => { setErr(""); go("settings"); }} />
        </>
      )}
    </Frame>
  );
}
