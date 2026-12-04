// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 영수증 여러 장 올리기 화면. 사진과 PDF를 모아 한 장씩 에이전트에 맡겨 지금 보는 사업의 초안으로 저장한다.
 * 에이전트는 묻지 않고 끝까지 진행하고, 확정은 사람이 나중에 한다. 두 장씩 나란히 처리한다.
 * 다 올린 뒤에는 방금 올린 서류 가운데 같은 거래의 것이 있는지 묶음 에이전트가 바로 살핀다.
 */
"use client";

import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Token } from "@astryxdesign/core/Token";
import { VStack } from "@astryxdesign/core/VStack";
import { useRef } from "react";
import { categoryChoices } from "@/lib/categories";
import type { Box } from "@/lib/mask";
import { isPdf, pdfToImages } from "@/lib/pdf";
import { won } from "@/lib/report";
import { missingFields, newExpense } from "@/lib/status";
import { deviceOriginals } from "../state/device";
import { makeMaskedImage, readAsDataUrl } from "../state/photo";
import { MANUAL } from "../state/run-once";
import type { BulkItem } from "../state/types";
import { draftReceipt } from "../state/use-expense-agent";
import type { App } from "./app";
import { Frame, GroupCard, Main, MaskBoard, Note, Sub } from "./parts";

export function BulkScreen({ app }: { app: App }) {
  const { nav: { go }, notices: { err, toast, setErr }, records, inputs } = app;
  const { settings, project, persist } = records;
  const { bulk, setBulk, bulkMemo, setBulkMemo, bulkBusy, setBulkBusy, bulkMask, setBulkMask } = inputs;
  const { SUBMITTER, lockOf, runGroup } = app.act;
  const groupPhase = app.groupAgent.phase;
  const resetClose = app.closeAgent.reset;
  const bulkRef = useRef<HTMLInputElement>(null);

  const BULK_MAX = 30;
  async function addBulkFiles(files: FileList | null) {
    if (!files) return;
    const room = BULK_MAX - bulk.length;
    const usable = [...files].filter((f) => f.type.startsWith("image/") || isPdf(f));
    const added: BulkItem[] = [];
    let skipped = files.length - usable.length;
    for (const f of usable) {
      try {
        // PDF는 쪽마다 한 장으로 센다. 같은 서류의 쪽들은 올린 뒤 묶음 에이전트가 한 건으로 합치자고 제안한다.
        const pdf = isPdf(f) ? await pdfToImages(f) : null;
        const shots: { name: string; raw: string; boxes?: Box[] }[] = pdf ? pdf.pages.map((raw, i, all) => ({ name: all.length > 1 ? `${f.name} ${i + 1}쪽` : f.name, raw, boxes: pdf.boxes[i] })) : [{ name: f.name, raw: await readAsDataUrl(f) }];
        for (const s of shots) {
          if (added.length >= room) { skipped++; continue; }
          added.push({ id: crypto.randomUUID(), name: s.name, raw: s.raw, boxes: s.boxes ?? [], state: "ready", note: "" }); // PDF는 미리 제안된 가림 상자를 깔아 둔다
        }
      } catch { skipped++; /* 읽지 못한 파일은 건너뛴다 */ }
    }
    setBulk((b) => [...b, ...added]);
    setErr(skipped ? `사진과 PDF만, 한 번에 ${BULK_MAX}장까지 올릴 수 있습니다 (PDF는 쪽마다 한 장). ${skipped}개는 빠졌습니다.` : "");
  }
  const patchBulk = (id: string, patch: Partial<BulkItem>) => setBulk((b) => b.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  /** 영수증 한 장을 에이전트에 맡겨 초안으로 저장한다. 묻지 않고 끝까지 진행시킨다. */
  async function runBulkOne(item: BulkItem) {
    patchBulk(item.id, { state: "running", note: "읽는 중…" });
    try {
      const image = await makeMaskedImage(item.raw, item.boxes);
      const id = `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      await deviceOriginals.put(id, await makeMaskedImage(item.raw, []));
      const base = newExpense({ id, project, submittedBy: SUBMITTER, evidence: { kind: "receipt", image, original: true } });
      const now = records.latest();
      const next = await draftReceipt(base, {
        image, memo: bulkMemo,
        history: now.list.map((e) => ({ project: e.project, item: e.item, budgetCategory: e.budgetCategory, paymentMethod: e.paymentMethod ?? "", amount: e.amount, date: e.date })),
        categories: categoryChoices(now.settings.categories, now.list.map((e) => e.budgetCategory)),
        org: settings.org, funder: settings.funder,
      }, (st) => patchBulk(item.id, { note: st.label }));
      persist([...records.latest().list, next]); // 초안으로 저장. 확정은 사람이 한다.
      const miss = missingFields(next);
      patchBulk(item.id, { state: "done", note: `${next.item || "항목 미입력"} · ${won(next.amount ?? 0)}${miss.length ? ` · 확인 필요: ${miss.join(", ")}` : ""}` });
    } catch (e: any) {
      patchBulk(item.id, { state: "error", note: (e?.message || "정리하지 못했습니다.").replace(MANUAL, "다시 시도하거나 한 장씩 올려 주세요.") });
    }
  }
  async function runBulk() {
    if (lockOf(project)) return setErr(lockOf(project));
    setBulkBusy(true); setErr(""); setBulkMask(null);
    const queue = bulk.filter((x) => x.state === "ready" || x.state === "error");
    // 두 장씩 나란히 처리한다.
    const worker = async () => { for (let it = queue.shift(); it; it = queue.shift()) await runBulkOne(it); };
    await Promise.all([worker(), worker()]);
    resetClose(); setBulkBusy(false);
    // 방금 올린 서류 가운데 같은 거래의 것이 있는지 바로 살핀다.
    void runGroup(true);
  }
  const todo = bulk.filter((x) => x.state === "ready" || x.state === "error").length;
  const done = bulk.filter((x) => x.state === "done").length;
  const target = bulk.find((x) => x.id === bulkMask);
  const stateLabel: Record<BulkItem["state"], [string, "gray" | "blue" | "green" | "red"]> = { ready: ["대기", "gray"], running: ["정리 중", "blue"], done: ["완료", "green"], error: ["실패", "red"] };
  return (
    <Frame title="영수증 여러 장 올리기" side={project}>
      {err ? <Banner status="error" title={err} /> : null}
      <Note>행사가 끝난 뒤 모아 둔 영수증을 한꺼번에 올리면, 에이전트가 한 장씩 읽어 "{project}" 사업의 기록 초안으로 정리합니다. 묻지 않고 끝까지 진행하며, 빠진 정보는 나중에 한 건씩 채웁니다.</Note>
      <input ref={bulkRef} id="bulk-files" type="file" accept="image/*,application/pdf,.pdf" multiple hidden onChange={(e) => { addBulkFiles(e.target.files); e.target.value = ""; }} />
      <Sub label={bulk.length ? "사진 더 추가" : "사진 선택 (여러 장)"} isDisabled={bulkBusy || bulk.length >= BULK_MAX} onClick={() => bulkRef.current?.click()} />
      <TextInput id="bulk-memo" label="공통 메모 (선택)" value={bulkMemo} placeholder="예: 11월 워크숍 준비물과 다과" onChange={setBulkMemo} />
      {target ? (
        <Card>
          <VStack gap={2}>
            <Heading level={3}>{target.name} 가리기</Heading>
            <MaskBoard src={target.raw} boxes={target.boxes} onAdd={(box) => patchBulk(target.id, { boxes: [...target.boxes, box] })} />
            <HStack gap={2}>
              <Sub label="되돌리기" isDisabled={!target.boxes.length} onClick={() => patchBulk(target.id, { boxes: target.boxes.slice(0, -1) })} />
              <Main label="가림 완료" onClick={() => setBulkMask(null)} />
            </HStack>
          </VStack>
        </Card>
      ) : null}
      {bulk.length ? (
        <List hasDividers edge="flush" data-testid="bulk-list">
          {bulk.map((x) => (
            <ListItem key={x.id} align="start"
              label={<Text>{x.name}</Text>}
              description={<Text type="supporting" color="secondary">{x.note || (x.boxes.length ? `가린 상자 ${x.boxes.length}개` : "가림 없음")}</Text>}
              endContent={
                <HStack gap={1.5} align="center">
                  <Token label={stateLabel[x.state][0]} color={stateLabel[x.state][1]} size="sm" />
                  {x.state === "ready" && !bulkBusy ? <>
                    <Button label="가리기" size="sm" variant="ghost" onClick={() => setBulkMask(x.id)} />
                    <Button label="빼기" size="sm" variant="ghost" onClick={() => setBulk((b) => b.filter((y) => y.id !== x.id))} />
                  </> : null}
                </HStack>
              } />
          ))}
        </List>
      ) : null}
      <Note>AI에는 여기서 가린 사진만 보냅니다. 이름이나 카드번호 전체가 보이는 영수증은 "가리기"로 가린 뒤 맡겨 주세요. 원본은 등록자와 승인자만 볼 수 있습니다.</Note>
      {done > 0 && !bulkBusy ? <Banner status="success" title={`${done}장을 초안으로 정리했습니다.`} description="목록에서 한 건씩 열어 확인하거나, 필수 정보가 다 채워진 초안을 한꺼번에 확정할 수 있습니다." /> : null}
      {toast ? <Banner status="success" title={toast} /> : null}
      {groupPhase !== "idle" && !bulkBusy ? <GroupCard app={app} /> : null}
      <VStack className="grow" />
      <Main label={bulkBusy ? `정리하는 중… (${done}/${bulk.length})` : todo ? `${todo}장 에이전트에게 맡기기` : "에이전트에게 맡기기"} isDisabled={bulkBusy || todo === 0} onClick={runBulk} />
      <Sub label="지출 목록으로" isDisabled={bulkBusy} onClick={() => { setBulk((b) => b.filter((x) => x.state !== "done")); go("list"); }} />
    </Frame>
  );
}
