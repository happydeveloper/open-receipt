// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 설정 화면. 단체 정보, 사업·행사와 거래처별 공유 링크, 예산, 내 역할, 공간, 단체 공간(초대·승인 방식·후원자용 보기),
 * 백업 내보내기·가져오기, 서명 원장을 한곳에서 다룬다.
 * 기록을 통째로 바꾸는 동작(백업 가져오기, 위험한 작업의 새로 시작·데모로 바꾸기)은 무엇이 바뀌는지 보여 주고 한 번 더 묻는다.
 * 확인하면 복구 지점을 남긴 뒤 바꾸고, 백업 카드의 "직전 상태로 되돌리기"로 돌아갈 수 있다.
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
import { useRef } from "react";
import { addCategory, removeCategory } from "@/lib/categories";
import { closedBy, isClosed } from "@/lib/closing";
import { totalAmount } from "@/lib/csv";
import { members, recordsFingerprint, shortPrint, summarize } from "@/lib/ledger";
import { buildReport, buildVendorReport, vendorOf, won } from "@/lib/report";
import { addProject, parseBackup, setBudget } from "@/lib/settings";
import { buildShare, encodeShare, LONG_LINK } from "@/lib/share";
import { withStatus } from "@/lib/status";
import { isLocked } from "@/lib/sync-crypto";
import { deviceOriginals } from "../state/device";
import { NO_POINT } from "./actions";
import type { App } from "./app";
import { Frame, Main, Note, Sub } from "./parts";

export function SettingsScreen({ app }: { app: App }) {
  const { nav: { go }, notices: { err, toast, setErr, setToast }, records, ledger, workspace, spaces, inputs } = app;
  const { list, settings, project, setProject, persist, keep, projects, vendors, budgetCats, lastBackupAt } = records;
  const { led, audits, summary: ledSum, problems: ledProblems } = ledger;
  const { meta, syncing, note: syncNote, setNote: setSyncNote, viewerLink, inviteLink, sync: doSync } = workspace;
  const { rows: spaceRows, active: activeSlot, open: switchSpace, max: SPACE_MAX } = spaces;
  const { danger, setDanger, importAsk, setImportAsk } = inputs;
  const { replaceAll, restoreNow, offerUndo } = app.act;
  const point = app.restore.info;
  const { newProject, setNewProject, newBudgetCat, setNewBudgetCat, confirmLeave, setConfirmLeave, confirmDrop, setConfirmDrop, spaceNote, setSpaceNote, scopeShare, setScopeShare, wsPass, setWsPass, wsPassErr, setWsPassErr } = inputs;
  const { leaveWorkspace, createWorkspace, exportBackup, removeSpace } = app.act;
  const resetClose = app.closeAgent.reset;
  const importRef = useRef<HTMLInputElement>(null);

  function createSpace() {
    const out = spaces.create();
    if (out === "full") return setSpaceNote(`공간은 ${SPACE_MAX}개까지 만들 수 있습니다. 쓰지 않는 공간을 지운 뒤 다시 만들어 주세요.`);
    if (out === "nospace") return setSpaceNote("저장 공간이 부족해 공간을 만들지 못했습니다.");
  }
  /** 사업 하나 또는 거래처 한 곳의 내역만 담은 공유 링크를 만들어 복사한다. 이름은 가리고, 사진은 담지 않는다. */
  async function copyScopeLink(kind: "project" | "vendor", name: string) {
    const subset = list.filter((e) => (kind === "vendor" ? vendorOf(e) === name : e.project === name));
    const r = kind === "vendor" ? buildVendorReport(list, name) : buildReport(list, name, undefined, settings.budgets[name], closedBy(settings.closed, name, settings.org));
    const proof = { fingerprint: await recordsFingerprint(subset), ledger: await summarize(ledger.latest().ledger) };
    const link = `${window.location.origin}/r#${await encodeShare({ ...buildShare(r, settings.org, { includeRows: true, showNames: false }), proof })}`;
    let note = `"${name}" 공유 링크를 복사했습니다.`;
    try { await navigator.clipboard.writeText(link); } catch { note = "복사하지 못했습니다. 아래 링크를 직접 선택해 복사해 주세요."; }
    if (link.length > LONG_LINK) note += " 링크가 길어 일부 메신저에서 잘릴 수 있습니다.";
    setScopeShare({ kind, name, link, note });
  }

  /** 방금 만든 공유 링크. 누른 쪽 카드(사업 또는 거래처) 안에 보인다. */
  const scopeResult = (kind: "project" | "vendor") => (scopeShare.kind === kind ? <>
    <TextInput id="scope-link" label={`"${scopeShare.name}" 공유 링크`} isReadOnly value={scopeShare.link} onChange={() => {}} />
    <Button label="열어 보기" width="100%" href={scopeShare.link} target="_blank" rel="noreferrer" />
    <Note>{scopeShare.note}</Note>
  </> : null);
  /** 백업 파일을 읽기만 한다. 이 앱의 백업이면 파일에 든 것과 지금 있는 것을 보여 주고 묻는다. 아직 아무것도 바꾸지 않는다. */
  async function readBackup(file: File | undefined) {
    if (!file) return;
    const text = await file.text();
    const back = parseBackup(text);
    if (!back) { setImportAsk(null); return setErr("열린영수증 백업 파일이 아닙니다. 설정 화면에서 내보낸 .json 파일을 선택해 주세요."); }
    let exportedAt = "";
    try { const at = JSON.parse(text).exportedAt; if (typeof at === "string") exportedAt = at.slice(0, 10); } catch { /* 내보낸 날을 모르는 파일 */ }
    setErr(""); setImportAsk({ name: file.name, exportedAt, org: back.settings.org, ...back });
  }
  /** "가져오기 확인": 복구 지점을 남긴 뒤 지금 기록을 파일의 기록으로 바꾼다. 남기지 못하면 바꾸지 않는다. */
  async function importBackup() {
    const back = importAsk;
    if (!back) return;
    const before = list.length;
    if (!(await app.restore.keep("import"))) return setErr(NO_POINT);
    setImportAsk(null);
    // 원본 사진을 이 기기의 보관함에 되돌려 놓는다 (예전 백업에는 원본이 없다).
    for (const [key, img] of Object.entries(back.originals)) await deviceOriginals.put(key, img);
    keep(back.settings); persist(back.expenses.map(withStatus));
    if (back.settings.projects[0]) setProject(back.settings.projects[0]);
    resetClose(); go("list");
    offerUndo({ kind: "replace", reason: "import", title: `백업에서 기록 ${back.expenses.length}건${Object.keys(back.originals).length ? `과 원본 사진 ${Object.keys(back.originals).length}장` : ""}을 가져왔습니다.`, count: before });
  }
  /** 통째로 바꾸기 전에 보이는 말. 단체 공간에 연결되어 있을 때만 연결이 끊긴다고 알린다. */
  const cutNote = meta.ws ? " 단체 공간 연결도 끊깁니다(다른 기기와 서버의 기록은 그대로입니다)." : "";
  const keptNote = " 바꾸기 전 상태는 복구 지점으로 남아 되돌릴 수 있습니다.";
  const upd = (k: "org" | "submitter" | "approver" | "funder") => (v: string) => keep({ ...settings, [k]: v });
  return (
    <Frame title="설정" side={settings.org}>
      {err ? <Banner status="error" title={err} /> : null}
      <TextInput id="s-org" label="단체 이름" value={settings.org} onChange={upd("org")} />
      <TextInput id="s-submitter" label="내 이름 (기록을 올리는 사람)" value={settings.submitter} onChange={upd("submitter")} />
      <TextInput id="s-approver" label="승인하는 사람" value={settings.approver} onChange={upd("approver")} />
      <TextInput id="s-funder" label="지원기관 (선택)" value={settings.funder} description="에이전트가 정산 지침을 찾을 때 참고합니다." onChange={upd("funder")} />
      <Card>
        <VStack gap={2}>
          <Heading level={3}>사업·행사</Heading>
          <Note>사업·행사마다 그 사업의 결산 내역만 담은 공유 링크를 보낼 수 있습니다. 사람 이름과 영수증 사진은 담기지 않습니다. 공유 범위나 이름 표시를 바꾸려면 결산보고서 화면의 "보고서 공유"를 쓰세요.</Note>
          <List hasDividers edge="flush" density="compact" data-testid="project-links">
            {projects.map((p) => {
              const mine = list.filter((e) => e.project === p);
              return (
                <ListItem key={p} label={isClosed(settings.closed, p) ? `${p} (마감)` : p} description={`${mine.length}건 · ${won(totalAmount(mine))}`}
                  endContent={<Button label="공유 링크 복사" tooltip={`${p} 공유 링크 복사`} size="sm" variant="secondary" isDisabled={!mine.length} onClick={() => copyScopeLink("project", p)} />} />
              );
            })}
          </List>
          {scopeResult("project")}
          <TextInput id="s-new-project" label="새 사업·행사 이름" value={newProject} placeholder="예: 겨울 캠프" onChange={setNewProject} />
          <Sub label="사업 추가" isDisabled={!newProject.trim()} onClick={() => { const n = newProject.trim(); keep(addProject(settings, n)); setProject(n); setNewProject(""); resetClose(); }} />
        </VStack>
      </Card>
      <Card data-testid="vendors">
        <VStack gap={2}>
          <Heading level={3}>거래처</Heading>
          <Note>기록에 적힌 거래처마다, 그 거래처와의 거래 내역만 담은 공유 링크를 보낼 수 있습니다. 서로 맞춰 볼 때 쓰세요. 같은 곳을 다른 이름으로 적었으면 따로 나옵니다.</Note>
          {vendors.length ? (
            <List hasDividers edge="flush" density="compact">
              {vendors.map((v) => (
                <ListItem key={v.name} label={v.name} description={`${v.count}건 · ${won(v.amount)}`}
                  endContent={<Button label="공유 링크 복사" tooltip={`${v.name} 공유 링크 복사`} size="sm" variant="secondary" onClick={() => copyScopeLink("vendor", v.name)} />} />
              ))}
            </List>
          ) : <Note>아직 거래처가 적힌 기록이 없습니다.</Note>}
          {scopeResult("vendor")}
          <Note>이 링크에는 링크를 만든 때의 합계와 내역만 담깁니다. 사람 이름과 영수증 사진은 담기지 않고, 서버에도 저장되지 않습니다. 링크를 가진 사람은 누구나 볼 수 있습니다.</Note>
        </VStack>
      </Card>
      <Card data-testid="budget-card">
        <VStack gap={2}>
          <Heading level={3}>예산 · {project}</Heading>
          <Note>예산 항목마다 배정한 금액을 적어 두면, 결산보고서에서 쓴 돈과 견줘 집행률과 남은 금액을 보여 줍니다. 비워 두면 예산 없이 쓴 금액만 보입니다. 여기 있는 항목은 지출을 기록할 때 고를 수 있고, 에이전트도 이 가운데에서 골라 채웁니다.</Note>
          {budgetCats.map((cat) => {
            // 기록에도 예산에도 쓰이지 않은 항목은 목록에서 뺄 수 있다.
            const inUse = list.some((e) => e.budgetCategory === cat) || Object.values(settings.budgets).some((b) => b?.[cat]);
            return (
              <HStack key={cat} gap={2} align="end">
                <VStack className="grow"><TextInput id={`budget-${cat}`} label={`${cat} 예산 (원)`} inputMode="numeric" value={settings.budgets[project]?.[cat] ? String(settings.budgets[project][cat]) : ""} placeholder="예: 200000"
                  onChange={(v) => { const d = v.replace(/[^\d]/g, ""); keep(setBudget(settings, project, cat, d === "" ? null : Number(d))); }} /></VStack>
                {!inUse && settings.categories.includes(cat) ? <Button label="빼기" variant="ghost" aria-label={`${cat} 항목 빼기`} onClick={() => keep({ ...settings, categories: removeCategory(settings.categories, cat) })} /> : null}
              </HStack>
            );
          })}
          <HStack gap={2} align="end">
            <VStack className="grow"><TextInput id="budget-new" label="예산 항목 추가" value={newBudgetCat} placeholder="예: 장학금" onChange={setNewBudgetCat} /></VStack>
            <Button label="추가" isDisabled={!newBudgetCat.trim() || budgetCats.includes(newBudgetCat.trim())} onClick={() => { keep({ ...settings, categories: addCategory(settings.categories, newBudgetCat) }); setNewBudgetCat(""); }} />
          </HStack>
        </VStack>
      </Card>
      <SegmentedControl label="내 역할" layout="fill" value={settings.role} onChange={(v) => keep({ ...settings, role: v === "approver" ? "approver" : "submitter" })}>
        <SegmentedControlItem value="submitter" label="기록을 올리는 사람" />
        <SegmentedControlItem value="approver" label="승인하는 사람" />
      </SegmentedControl>
      <Card data-testid="spaces">
        <VStack gap={2}>
          <Heading level={3}>공간</Heading>
          <Note>단체가 여럿이거나 사업마다 다른 사람들과 나눠 쓰려면 공간을 더 만드세요. 공간마다 기록, 설정, 초대 링크가 따로이고 서로 섞이지 않습니다.</Note>
          <List hasDividers edge="flush" density="compact">
            {spaceRows.map((sp) => {
              const here = sp.slot === activeSlot();
              const about = `기록 ${sp.count}건 · ${sp.connected ? (sp.locked ? "함께 쓰는 공간 (암호)" : "함께 쓰는 공간") : here ? "이 기기에서만" : "이 기기에서만 (열어서 초대 링크를 만드세요)"}`;
              return (
                <ListItem key={sp.slot || "first"} data-testid="space-row" label={sp.org || "이름 없는 공간"} description={here ? `${about} · 지금 열려 있음` : about}
                  endContent={here ? (sp.connected
                    ? <Button label="초대 복사" tooltip="이 공간의 초대 링크 복사" size="sm" variant="secondary" onClick={async () => { try { await navigator.clipboard.writeText(inviteLink); setSpaceNote("이 공간의 초대 링크를 복사했습니다."); } catch { setSpaceNote("복사하지 못했습니다. 아래 단체 공간 카드에서 링크를 직접 복사해 주세요."); } }} />
                    : <Button label={syncing ? "만드는 중…" : "초대 링크 만들기"} size="sm" variant="secondary" isDisabled={syncing} onClick={createWorkspace} />
                  ) : (
                    <HStack gap={1}>
                      <Button label="열기" tooltip={`${sp.org || "이름 없는 공간"} 열기`} size="sm" variant="secondary" onClick={() => switchSpace(sp.slot)} />
                      {sp.connected ? <Button label="초대 복사" tooltip="이 공간의 초대 링크 복사" size="sm" variant="ghost" onClick={async () => { try { await navigator.clipboard.writeText(`${window.location.origin}/app#${sp.invite}`); setSpaceNote(`"${sp.org || "이름 없는 공간"}" 초대 링크를 복사했습니다.`); } catch { setSpaceNote("복사하지 못했습니다. 그 공간을 열어 초대 링크를 직접 복사해 주세요."); } }} /> : null}
                      <Button label={confirmDrop === sp.slot ? "지우기 확인" : "지우기"} size="sm" variant={confirmDrop === sp.slot ? "destructive" : "ghost"} onClick={() => (confirmDrop === sp.slot ? removeSpace(sp.slot) : setConfirmDrop(sp.slot))} />
                      {confirmDrop === sp.slot ? <Button label="취소" size="sm" variant="secondary" onClick={() => setConfirmDrop(null)} /> : null}
                    </HStack>
                  )} />
              );
            })}
          </List>
          {confirmDrop !== null ? <Banner status="warning" title="이 기기에서만 지워집니다" description="단체 공간에 올라간 기록은 서버와 다른 기기에 남고, 초대 링크로 다시 참여할 수 있습니다. 이 기기에서만 쓰던 공간의 기록은 되살릴 수 없으니, 먼저 그 공간을 열어 백업을 내보내세요." /> : null}
          <Sub label="새 공간 만들기" isDisabled={spaceRows.length >= SPACE_MAX} onClick={createSpace} />
          {spaceNote ? <Note>{spaceNote}</Note> : null}
        </VStack>
      </Card>
      <Card data-testid="workspace">
        <VStack gap={3}>
          <Heading level={3}>단체 공간 (기기 간 공유)</Heading>
          {meta.ws ? <>
            <Note>초대 링크를 받은 사람은 자기 기기에서 같은 기록을 보고, 올리고, 승인할 수 있습니다. 기록은 기기에서 암호화되어 오가므로 서버는 내용을 읽을 수 없습니다.</Note>
            {isLocked(meta.ws)
              ? <Banner status="success" title="암호로 잠긴 공간입니다" description="초대 링크와 암호를 둘 다 알아야 참여할 수 있습니다. 암호는 링크와 다른 길(전화, 만나서)로 알려 주세요. 암호는 어디에도 저장되지 않아 이 화면에서 다시 볼 수 없습니다." data-testid="ws-locked" />
              : <Banner status="warning" title="암호 없는 공간입니다" description="초대 링크를 가진 사람은 누구나 참여할 수 있으니 단체 사람에게만 보내세요. 암호를 걸려면 이 기기의 연결을 끊고 암호를 정해 단체 공간을 새로 만든 뒤, 새 초대 링크를 보내면 됩니다. 이 기기의 기록은 새 공간으로 올라갑니다." data-testid="ws-open" />}
            <TextInput id="invite-link" label="초대 링크" isReadOnly value={inviteLink} onChange={() => {}} />
            <HStack gap={2}>
              <Sub label="초대 링크 복사" onClick={async () => { try { await navigator.clipboard.writeText(inviteLink); setSyncNote("초대 링크를 복사했습니다."); } catch { setSyncNote("복사하지 못했습니다. 링크를 직접 선택해 복사해 주세요."); } }} />
              <Sub label={syncing ? "동기화하는 중…" : "지금 동기화"} isDisabled={syncing} onClick={() => doSync()} />
            </HStack>
            <Note>{syncNote || (meta.syncedAt ? `마지막 동기화 ${new Date(meta.syncedAt).toLocaleString("ko-KR")}` : "아직 동기화하지 않았습니다.")}</Note>
            <Heading level={3}>승인하는 사람</Heading>
            <Note>기본은 "승인하는 사람"으로 참여한 기기만 승인하고, 자기가 올린 지출은 승인하지 못합니다. 총무가 올리고 승인까지 하는 단체라면 "등록자도 승인"으로 바꾸세요. 누가 승인했는지와 직접 올린 지출이었는지는 기록의 이력과 서명에 남습니다.</Note>
            <SegmentedControl label="승인하는 사람" layout="fill" value={settings.submitterApproves ? "anyone" : "approver"} onChange={(v) => keep({ ...settings, submitterApproves: v === "anyone" })}>
              <SegmentedControlItem value="approver" label="승인자만" />
              <SegmentedControlItem value="anyone" label="등록자도 승인" />
            </SegmentedControl>
            <Heading level={3}>후원자용 보기</Heading>
            <Note>후원자는 결산보고서와 가린 영수증만 볼 수 있습니다. 원본 사진은 볼 수 없고, 기록을 고칠 수도 없습니다. 기록이 바뀌면 보고서도 따라 바뀝니다.</Note>
            <SegmentedControl label="후원자용 보기" layout="fill" value={settings.sponsorView ? "on" : "off"} onChange={(v) => keep({ ...settings, sponsorView: v === "on" })}>
              <SegmentedControlItem value="off" label="닫힘" />
              <SegmentedControlItem value="on" label="열림" />
            </SegmentedControl>
            {settings.sponsorView ? <>
              <SegmentedControl label="후원자에게 이름 표시" layout="fill" value={settings.sponsorNames ? "show" : "hide"} onChange={(v) => keep({ ...settings, sponsorNames: v === "show" })}>
                <SegmentedControlItem value="hide" label="이름 가림" />
                <SegmentedControlItem value="show" label="이름 표시" />
              </SegmentedControl>
              <TextInput id="viewer-link" label="후원자용 보기 링크" isReadOnly value={viewerLink} onChange={() => {}} />
              <Sub label="후원자용 링크 복사" onClick={async () => { try { await navigator.clipboard.writeText(viewerLink); setSyncNote("후원자용 링크를 복사했습니다."); } catch { setSyncNote("복사하지 못했습니다. 링크를 직접 선택해 복사해 주세요."); } }} />
            </> : null}
            {confirmLeave
              ? <HStack gap={2}><Button label="연결 끊기 확인" variant="destructive" width="100%" onClick={leaveWorkspace} /><Sub label="취소" onClick={() => setConfirmLeave(false)} /></HStack>
              : <Button label="이 기기의 연결 끊기" variant="ghost" onClick={() => setConfirmLeave(true)} />}
            {confirmLeave ? <Note>연결을 끊어도 이 기기의 기록은 남습니다. 다시 참여하려면 초대 링크가 필요하니 먼저 복사해 두세요.</Note> : null}
          </> : <>
            {spaceRows.length > 1 ? <Banner status="warning" title="이 공간은 아직 초대 링크가 없습니다" description="초대 링크는 공간마다 따로 만듭니다. 다른 공간의 링크로는 이 공간의 기록을 볼 수 없으니, 여러 사람이 이 공간에 올리려면 아래에서 단체 공간을 만들어 새 링크를 보내세요." data-testid="ws-none" /> : null}
            <Note>총무와 승인자가 각자 기기에서 같은 기록을 쓰려면 단체 공간을 만드세요. 만든 뒤 나오는 초대 링크를 보내면 됩니다.</Note>
            <TextInput id="ws-pass" type="password" label="단체 공간 암호 (선택)" value={wsPass} placeholder="6자 이상" status={wsPassErr ? { type: "error", message: wsPassErr } : undefined} onChange={(v) => { setWsPass(v); setWsPassErr(""); }} />
            <Note>암호를 정하면 초대 링크와 암호를 둘 다 알아야 참여할 수 있어, 링크가 다른 곳으로 새어도 기록을 열거나 고칠 수 없습니다. 암호는 서버에 보내지 않고 저장하지도 않습니다. 잊으면 되찾을 수 없으니 따로 적어 두세요.</Note>
            <Sub label={syncing ? "만드는 중…" : "단체 공간 만들기"} isDisabled={syncing} onClick={createWorkspace} />
            {syncNote ? <Note>{syncNote}</Note> : null}
          </>}
        </VStack>
      </Card>
      <Card>
        <VStack gap={2}>
          <Heading level={3}>백업</Heading>
          <Note>기록은 이 브라우저에만 저장됩니다. 백업 파일에는 기록, 가린 사진, 원본 사진이 모두 들어갑니다. 원본에는 가리지 않은 개인정보가 있으니 파일을 안전한 곳에 두세요.</Note>
          {toast ? <Banner status="success" title={toast} /> : null}
          {lastBackupAt ? <Note>마지막 백업: {lastBackupAt.slice(0, 10)}</Note> : null}
          {point ? (
            <VStack gap={2} data-testid="restore-point">
              <Banner status="info" title="직전 상태로 되돌리기" description={`${point.at.slice(0, 16).replace("T", " ")} · ${point.label} 전 · 기록 ${point.count}건`} />
              <Sub label="직전 상태로 되돌리기" onClick={restoreNow} />
              <Note>복구 지점은 하나만 보관합니다. 다음에 통째로 바꾸는 동작을 하면 이 복구 지점은 새것으로 바뀝니다.</Note>
            </VStack>
          ) : null}
          {importAsk ? (
            <VStack gap={2} data-testid="import-confirm">
              <Banner status="warning" title="백업을 가져올까요?" description={<>
                <Text display="block">{`${importAsk.name} · 파일의 기록 ${importAsk.expenses.length}건 · 원본 사진 ${Object.keys(importAsk.originals).length}장 · 내보낸 날 ${importAsk.exportedAt || "알 수 없음"}${importAsk.org ? ` · ${importAsk.org}` : ""}`}</Text>
                <Text display="block">{`지금 기록 ${list.length}건이 파일의 기록으로 바뀝니다. 합치지 않습니다.${keptNote}`}</Text>
                {meta.ws ? <Text display="block">단체 공간 연결은 그대로입니다. 다음 동기화에서 다른 기기의 기록과 다시 합쳐집니다.</Text> : null}
              </>} />
              <HStack gap={2}><Button label="가져오기 확인" variant="destructive" width="100%" onClick={importBackup} /><Sub label="취소" onClick={() => setImportAsk(null)} /></HStack>
            </VStack>
          ) : null}
          <input ref={importRef} id="import" type="file" accept="application/json,.json" hidden onChange={(e) => { void readBackup(e.target.files?.[0]); e.target.value = ""; }} />
          <HStack gap={2}>
            <Sub label="백업 내보내기" onClick={exportBackup} />
            <Sub label="백업 가져오기" onClick={() => importRef.current?.click()} />
          </HStack>
        </VStack>
      </Card>
      <Card data-testid="ledger">
        <VStack gap={2}>
          <Heading level={2}>서명 원장</Heading>
          <Note>기록을 올리거나 고치거나 승인할 때마다 이 기기의 열쇠로 서명해 원장에 한 줄씩 남깁니다. 단체 공간의 모든 기기가 서로의 원장 사본을 갖고, 동기화할 때마다 검증합니다.</Note>
          <List hasDividers edge="flush" density="compact">
            <ListItem label={<Text color="secondary">이 기기의 열쇠</Text>} endContent={<Text hasTabularNumbers>{led.me ? led.me.key.slice(0, 8) : "첫 기록 때 만듭니다"}</Text>} />
            <ListItem label={<Text color="secondary">원장 지문</Text>} endContent={<Text id="ledger-head" hasTabularNumbers>{ledSum && ledSum.entries ? shortPrint(ledSum.head) : "아직 없음"}</Text>} />
            <ListItem label={<Text color="secondary">서명</Text>} endContent={<Text id="ledger-size">{ledSum ? `${ledSum.entries}줄 · 기기 ${ledSum.devices}대` : ""}</Text>} />
          </List>
          {members(led.ledger).length ? (
            <List hasDividers edge="flush" density="compact">
              {members(led.ledger).map((m) => (
                <ListItem key={m.key} data-testid="ledger-member"
                  label={`${m.name || "이름 없음"}${led.me?.key === m.key ? " (이 기기)" : ""}`}
                  description={`${m.role === "approver" ? "승인하는 사람" : "기록을 올리는 사람"} · 열쇠 ${m.key.slice(0, 8)} · ${m.firstAt.slice(0, 10)}부터`}
                  endContent={<Text hasTabularNumbers>{`${m.entries}줄`}</Text>} />
              ))}
            </List>
          ) : null}
          {ledProblems.length
            ? <Banner status="error" title={`받은 원장에서 문제 ${ledProblems.length}건을 발견했습니다`} description={`${ledProblems.map((x) => x.text).join(" / ")}. 문제가 있는 사본은 받지 않고 이 기기의 사본을 지켰습니다.`} data-testid="ledger-problem" />
            : meta.ws && meta.syncedAt ? <Note>마지막 동기화에서 받은 원장을 모두 검증했습니다. 문제가 없습니다.</Note> : null}
          {(() => {
            const bad = meta.ws ? list.filter((e) => audits[e.id]?.approval && !audits[e.id].approval!.ok).length : 0;
            return bad ? <Banner status="warning" title={`승인 서명을 확인할 수 없는 기록 ${bad}건`} description="기록 상세에서 이유를 볼 수 있습니다." /> : null;
          })()}
          <Note>이름과 역할은 각 기기가 스스로 밝힌 값입니다. 서명은 "이 열쇠를 가진 기기가 이 내용을 남겼고 그 뒤로 바뀌지 않았다"를 증명하며, 내용이 사실인지는 증명하지 않습니다.</Note>
        </VStack>
      </Card>
      <Button label="개발자 안내 (에이전트 API)" width="100%" href="/developers" />
      <Sub label="소개 다시 보기" onClick={() => { setErr(""); go("intro"); }} />
      <Card data-testid="danger">
        <VStack gap={2}>
          <Heading level={3}>위험한 작업</Heading>
          <Note>이 공간의 기록을 통째로 바꾸는 작업입니다. 누르면 무엇이 사라지는지 보여 주고 한 번 더 묻습니다.</Note>
          {danger === "closed" ? <Button label="위험한 작업 펼치기" variant="ghost" onClick={() => setDanger("open")} /> : null}
          {danger === "open" ? <>
            <Sub label="이 공간 비우고 새로 시작" onClick={() => setDanger("start-over")} />
            <Sub label="데모 데이터로 바꾸기" onClick={() => setDanger("demo")} />
            <Button label="접기" variant="ghost" onClick={() => setDanger("closed")} />
          </> : null}
          {danger === "start-over" || danger === "demo" ? <>
            <Banner status="warning" data-testid="danger-confirm"
              title={danger === "demo" ? "데모 데이터로 바꿀까요?" : "이 공간을 비우고 새로 시작할까요?"}
              description={danger === "demo"
                ? `지금 기록 ${list.length}건과 설정이 바뀝니다.${cutNote}${keptNote}`
                : `지금 기록 ${list.length}건이 지워집니다. 단체 이름, 내 이름, 사업 목록은 남습니다.${cutNote}${keptNote}`} />
            <HStack gap={2}><Button label="바꾸기 확인" variant="destructive" width="100%" onClick={() => replaceAll(danger)} /><Sub label="취소" onClick={() => setDanger("closed")} /></HStack>
          </> : null}
        </VStack>
      </Card>
      <VStack className="grow" />
      <Main label="지출 목록으로" onClick={() => go("list")} />
    </Frame>
  );
}
