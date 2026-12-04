// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 지출 추가 화면. 단계(step)에 따라 내용을 바꿔 보여 준다.
 *
 *   upload 사진·PDF 올리기   alt 영수증이 없을 때의 대체 증빙(증빙 보완도 이 단계)   mask 가릴 부분 확인
 *   agent 에이전트가 정리 → 질문에 답하기 → 증빙 묶음   edit 직접 입력   saved 저장 완료
 *   attach 이미 있는 지출에 거래명세서 같은 자료를 붙여 한 거래로 묶는다
 *
 * 흐름: (startAdd) → pick → startAgent(callAgent) → 질문에 답하기 → confirm.
 * 나가는 길: 새 지출을 적는 모든 단계에 "그만두기"가 있다. 적은 것이 없으면 바로 온 곳으로 가고, 있으면
 * 나중에 이어 쓰기 / 버리고 나가기 / 계속 쓰기를 묻는다. 저장된 기록을 고치는 직접 입력에는 "취소"가 있고,
 * 증빙 보완과 자료 붙이기는 온 곳(inputs.origin: 상세 또는 검토)으로 돌아간다.
 * 이 화면으로 들어오는 길(startAdd, editExisting, startFix, startAttach)은 actions.ts에 있다.
 * 지금 다루는 지출(cur)과 단계·사진·가림 상자는 화면 입력값(inputs.ts)에 있어, 화면을 옮겨도 남는다.
 * 에이전트는 초안만 채운다. 저장은 "내용 확정"을 누를 때 records.persist로 한다.
 */
"use client";

import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { DateInput } from "@astryxdesign/core/DateInput";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { List, ListItem } from "@astryxdesign/core/List";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Token } from "@astryxdesign/core/Token";
import { VStack } from "@astryxdesign/core/VStack";
import { useRef } from "react";
import { editField, fallbackSummary } from "@/lib/flow";
import { groupable } from "@/lib/group";
import { isPdf, PDF_MAX_PAGES, pdfToImages } from "@/lib/pdf";
import { ATTACH_LABELS, newAttachmentId, photoKey } from "@/lib/photos";
import { won } from "@/lib/report";
import { DEMO_PROJECT } from "@/lib/seed";
import { attachEvidence, evidenceMissing, findDuplicates, openItems, reconfirmExpense, withStatus } from "@/lib/status";
import { PAYMENT_LABEL, STATUS_LABEL, type Expense, type PaymentMethod } from "@/lib/types";
import { deviceOriginals } from "../state/device";
import { makeMaskedImage, readAsDataUrl } from "../state/photo";
import type { Step } from "../state/types";
import { draftLine } from "./actions";
import type { App } from "./app";
import { DupBanner, Frame, Log, Main, MaskBoard, md, Note, STATUS_COLOR, Sub } from "./parts";

const PAY_OPTIONS = (Object.keys(PAYMENT_LABEL) as PaymentMethod[]).map((p) => ({ value: p, label: PAYMENT_LABEL[p] }));
const ALT_OPTIONS = ["이체확인증", "거래명세서", "사유서", "기타"].map((v) => ({ value: v, label: v }));
const ATTACH_OPTIONS = ATTACH_LABELS.map((v) => ({ value: v, label: v }));

export function AddScreen({ app }: { app: App }) {
  const { nav: { go }, notices: { err, toast, setErr, setToast }, records, expenseAgent, inputs } = app;
  const { list, settings, project, setProject, persist, projects, allCats } = records;
  const { phase, steps, questions, guide } = expenseAgent;
  const { origin, leaveAsk, setLeaveAsk } = inputs;
  const { quitAdd, quitLater, quitDrop, draftDone } = app.act;
  const { cur, setCur, step, setStep, editing, setEditing, memo, setMemo, raw, setRaw, prefilled, refundMode, setRefundMode, morePages, setMorePages, pdfPage, setPdfPage, attLabel, setAttLabel, boxes, setBoxes, autoBoxes, keepPdfBoxes } = inputs;
  const { SUBMITTER, lockOf, startAdd, startAttach, applyMerge } = app.act;
  const resetClose = app.closeAgent.reset;
  const fileRef = useRef<HTMLInputElement>(null);
  /** 이미 저장된 기록 (수정으로 들어왔을 때). 새 지출이면 없다 */
  const stored = list.find((x) => x.id === cur.id);
  /** 새 지출을 적는 중인지. 그러면 모든 단계에 "그만두기"가 나온다 */
  const isNew = !stored && !editing && step !== "saved" && step !== "attach";
  const quit = isNew ? <Button label="그만두기" variant="ghost" width="100%" onClick={quitAdd} /> : null;

  const set = <K extends keyof Expense>(k: K, v: Expense[K]) => setCur((c) => editField(c, k, v));
  /** PDF의 첫 쪽을 영수증으로 올린 뒤, 나머지 쪽을 같은 지출의 자료로 이어서 붙인다. */
  function attachRestOfPdf(e: Expense) {
    const [next, ...rest] = morePages;
    if (!next) return;
    setCur(e); setEditing(true); setRaw(next); setMorePages(rest); setBoxes(autoBoxes(next)); setErr(""); setAttLabel(ATTACH_LABELS[0]);
    setPdfPage((p) => (p ? { ...p, no: p.no + 1 } : p));
    inputs.setOrigin({ view: "detail", id: e.id });
    setStep("attach"); go("add");
  }
  /** 고른 사진을 가려서 이 지출에 붙인다. 새 지출을 만들지 않으므로 건수와 금액은 그대로다. */
  async function saveAttach() {
    if (!raw) return;
    try {
      const before = list.find((x) => x.id === cur.id);
      if (!before) throw new Error("먼저 지출을 저장한 뒤에 자료를 붙일 수 있습니다.");
      const id = newAttachmentId();
      const image = await makeMaskedImage(raw, boxes);
      // 원본은 영수증과 같이 이 기기의 보관함에만 둔다.
      await deviceOriginals.put(photoKey(before.id, id), await makeMaskedImage(raw, []));
      // PDF에서 온 쪽이면 몇 쪽인지 이름에 붙인다 (예: 거래명세서 2쪽).
      const label = pdfPage && pdfPage.total > 1 ? `${attLabel} ${pdfPage.no}쪽` : attLabel;
      const e = attachEvidence(before, { id, label, image, original: true }, SUBMITTER);
      persist(list.map((x) => (x.id === e.id ? e : x)));
      resetClose(); setCur(e); setBoxes([]);
      // PDF의 다음 쪽이 남아 있으면 이어서 보여 준다. 쪽마다 가릴 곳이 다르므로 한 쪽씩 확인한다.
      if (morePages.length) {
        const [next, ...rest] = morePages;
        setRaw(next); setBoxes(autoBoxes(next)); setMorePages(rest); setPdfPage((p) => (p ? { ...p, no: p.no + 1 } : p));
        setToast(`${label}을 붙였습니다. 다음 쪽을 확인해 주세요 (남은 ${morePages.length}쪽).`); window.scrollTo(0, 0);
        return;
      }
      setRaw(null); setPdfPage(null);
      go({ view: "detail", id: e.id }); setToast(`${attLabel} 자료를 이 지출에 붙였습니다.${before.approvedBy ? " 승인이 풀렸으니 다시 승인받아 주세요." : ""}`);
    } catch (e: any) { setErr(e.message || "자료를 붙이지 못했습니다."); }
  }
  async function pick(file: File | undefined) {
    if (!file) return;
    setToast("");
    if (isPdf(file)) {
      // PDF는 쪽마다 그림으로 바꾼다. 첫 쪽부터 보여 주고, 나머지는 차례로 이어서 붙인다.
      try {
        const { pages, boxes: found, total } = await pdfToImages(file);
        if (!pages.length) throw new Error("PDF에 쪽이 없습니다.");
        keepPdfBoxes(pages, found);
        setRaw(pages[0]); setMorePages(pages.slice(1)); setPdfPage({ no: 1, total: pages.length }); setBoxes(found[0] ?? []);
        setErr(total > pages.length ? `PDF가 ${total}쪽이라 앞의 ${PDF_MAX_PAGES}쪽만 올립니다.` : "");
        if (found[0]?.length) setToast(`PDF에서 개인정보로 보이는 곳 ${found[0].length}군데를 미리 가렸습니다. 맞는지 확인하고, 필요 없는 상자는 "되돌리기"로 지워 주세요.`);
      } catch (e: any) { setErr(e.message); }
      return;
    }
    if (!file.type.startsWith("image/")) return setErr("사진 파일(JPG, PNG 등)이나 PDF만 올릴 수 있습니다.");
    try { setRaw(await readAsDataUrl(file)); setBoxes([]); setErr(""); setMorePages([]); setPdfPage(null); } catch (e: any) { setErr(e.message); }
  }
  async function useDemoReceipt() {
    try {
      const res = await fetch("/demo-receipt.png");
      if (!res.ok) throw new Error();
      setRaw(await readAsDataUrl(await res.blob())); setBoxes([]); setErr("");
      if (!memo) setMemo("간식 샀어요");
    } catch { setErr("가상 영수증을 불러오지 못했습니다. 사진을 직접 선택해 주세요."); }
  }

  const history = () =>
    list.filter((e) => e.id !== cur.id).map((e) => ({ project: e.project, item: e.item, budgetCategory: e.budgetCategory, paymentMethod: e.paymentMethod ?? "", amount: e.amount, date: e.date }));

  /** 에이전트를 시작하거나, 질문에 답한 뒤 이어서 돌린다 (AG-UI run). 결과가 반영된 기록을 화면에 올린다. 저장하지 않는다. */
  async function callAgent(base: Expense, opts: { image?: string; resume?: boolean }) {
    setErr(""); setStep("agent"); window.scrollTo(0, 0);
    const input = { image: opts.image, memo, history: history(), categories: allCats, org: settings.org, funder: settings.funder, project };
    const out = await (opts.resume ? expenseAgent.answer(base, input) : expenseAgent.start(base, input));
    // 도는 사이에 화면을 떠났으면 결과를 쓰지 않는다.
    if (out.stale) return;
    if (out.error !== undefined) setErr(out.error);
    else setCur(out.record);
  }
  async function startAgent() {
    try {
      let base = cur;
      let image: string | undefined;
      if (raw) {
        image = await makeMaskedImage(raw, boxes);
        // 원본(가리지 않은 사진)은 이 기기의 보관함에만 둔다. AI에는 가린 사진만 간다.
        await deviceOriginals.put(cur.id, await makeMaskedImage(raw, []));
        base = withStatus({ ...cur, evidence: { kind: "receipt", image, original: true } });
        setCur(base);
      }
      await callAgent(base, { image });
    } catch (e: any) {
      setErr(e.message); expenseAgent.fail(); setStep("agent");
    }
  }

  function confirm() {
    let e = cur;
    if (!e.summary) e = { ...e, summary: fallbackSummary(e) };
    if (guide.checklist.length) e = { ...e, guidance: { query: "", sources: guide.sources, checklist: guide.checklist, searchedAt: new Date().toISOString() } };
    // 마감된 사업으로는 올릴 수 없고, 마감된 사업에 있던 기록도 바꿀 수 없다.
    const lock = lockOf(e.project) || lockOf(list.find((x) => x.id === e.id)?.project);
    if (lock) { setErr(lock); window.scrollTo(0, 0); return; }
    e = reconfirmExpense(e, SUBMITTER, list.find((x) => x.id === e.id));
    persist(list.some((x) => x.id === e.id) ? list.map((x) => (x.id === e.id ? e : x)) : [...list, e]);
    if (e.project) setProject(e.project);
    resetClose();
    // 새 지출이었으면 적던 지출은 이제 기록이다. 이 탭에 남겨 둔 것을 지운다.
    if (!stored) draftDone();
    setCur(e); setStep("saved"); window.scrollTo(0, 0);
  }
  function saveFix() {
    const e = withStatus(cur);
    if (lockOf(e.project)) return setErr(lockOf(e.project));
    persist(list.map((x) => (x.id === e.id ? e : x)));
    resetClose();
    // 온 곳(검토 또는 상세)으로 돌아간다.
    go(origin); setToast(evidenceMissing(e) ? "저장했습니다. 증빙은 아직 보완이 필요합니다." : "증빙을 보완했습니다.");
  }
  /** 지금 올리던 서류를 새 지출로 저장하지 않고, 이미 있는 기록의 자료로 붙인다. */
  async function attachToExisting(existing: Expense) {
    try {
      const merged = await applyMerge(existing, [cur]);
      draftDone();
      setCur(merged); go({ view: "detail", id: merged.id }); setToast("새 지출을 만들지 않고, 이 기록의 자료로 붙였습니다.");
    } catch (e: any) { setErr(e.message || "자료를 붙이지 못했습니다."); }
  }
  const title: Record<Step, string> = { upload: "지출 추가", alt: "대체 증빙", mask: "가릴 부분 확인", agent: phase === "done" ? "증빙 묶음" : "에이전트가 정리 중", edit: "직접 입력", saved: "저장 완료", attach: "자료 붙이기" };
  const ai = (k: string) => (cur.aiDrafted.includes(k) ? "AI가 채운 초안입니다. 틀리면 고쳐 주세요." : undefined);
  const text = (k: "date" | "merchant" | "item" | "purpose" | "project" | "budgetCategory" | "payer", label: string, placeholder = "", id = `f-${k}`) => (
    <TextInput id={id} label={label} value={cur[k]} placeholder={placeholder} description={ai(k)} onChange={(v) => set(k, v)} />
  );
  /** 예산 항목을 눌러서 고르는 단추들. 단체의 목록에서 끌어다 쓴다. 목록에 없는 이름은 위 칸에 직접 적는다. */
  const catChips = (
    <HStack gap={1} wrap="wrap" data-testid="cat-chips">
      {allCats.map((c) => <Button key={c} label={c} size="sm" variant={cur.budgetCategory === c ? "primary" : "secondary"} onClick={() => set("budgetCategory", cur.budgetCategory === c ? "" : c)} />)}
    </HStack>
  );
  const dateField = (
    <DateInput id="f-date" label="일자" placeholder="날짜 선택" value={/^\d{4}-\d{2}-\d{2}$/.test(cur.date) ? (cur.date as any) : undefined} description={ai("date")}
      onChange={(v) => set("date", v ?? "")} />
  );
  // 환불(되돌려 받은 돈)은 금액을 음수로 저장한다. 입력 칸에는 숫자만 넣고, 지출인지 환불인지는 따로 고른다.
  const isRefund = cur.amount != null ? cur.amount < 0 : refundMode;
  const amountField = (
    <VStack gap={2}>
      <TextInput id="f-amount" label="금액 (원)" inputMode="numeric" value={cur.amount == null ? "" : String(Math.abs(cur.amount))} description={isRefund ? "환불로 기록합니다. 합계에서 이 금액만큼 빠집니다." : ai("amount")}
        onChange={(v) => { const d = v.replace(/[^\d]/g, ""); set("amount", d === "" ? null : Number(d) * (isRefund ? -1 : 1)); }} />
      <SegmentedControl label="지출인지 환불인지" layout="fill" size="sm" value={isRefund ? "refund" : "spend"}
        onChange={(v) => { const refund = v === "refund"; setRefundMode(refund); if (cur.amount != null && cur.amount < 0 !== refund) set("amount", -cur.amount); }}>
        <SegmentedControlItem value="spend" label="지출" />
        <SegmentedControlItem value="refund" label="환불 (되돌려 받음)" />
      </SegmentedControl>
    </VStack>
  );
  const payField = (
    <Selector id="f-pay" label="결제 방식" placeholder="선택" options={PAY_OPTIONS} value={cur.paymentMethod ?? undefined} description={ai("paymentMethod")}
      onChange={(v) => set("paymentMethod", (v || null) as PaymentMethod | null)} />
  );
  const reimbField = (
    <VStack gap={2}>
      {text("payer", "결제자", "예: 김○○", "q-payer")}
      <SegmentedControl label="환급 여부" layout="fill" value={cur.reimbursement} onChange={(v) => set("reimbursement", v as Expense["reimbursement"])}>
        <SegmentedControlItem value="needed" label="환급 필요" />
        <SegmentedControlItem value="not_needed" label="필요 없음" />
      </SegmentedControl>
    </VStack>
  );
  function askControl(f: string) {
    if (f === "project") return (
      <VStack gap={2}>
        <HStack gap={2} wrap="wrap">{projects.filter(Boolean).slice(0, 2).map((p) => <Button key={p} label={p} size="sm" variant={cur.project === p ? "primary" : "secondary"} onClick={() => set("project", p)} />)}</HStack>
        <TextInput id="q-project" label="사업·행사 이름" isLabelHidden value={cur.project} placeholder="직접 입력" onChange={(v) => set("project", v)} />
      </VStack>
    );
    if (f === "reimbursement" || f === "payer") return reimbField;
    if (f === "purpose") return <TextInput id="q-purpose" label="목적" isLabelHidden value={cur.purpose} placeholder="예: 워크숍 다과 구매" onChange={(v) => set("purpose", v)} />;
    if (f === "budgetCategory") return <VStack gap={2}><TextInput id="q-budget" label="예산 항목" isLabelHidden value={cur.budgetCategory} placeholder="아래에서 고르거나 직접 적으세요" onChange={(v) => set("budgetCategory", v)} />{catChips}</VStack>;
    if (f === "amount") return amountField;
    if (f === "paymentMethod") return payField;
    if (f === "date") return dateField;
    if (f === "merchant") return text("merchant", "가맹점");
    return text("item", "항목", "예: 행사 다과");
  }
  // 지금 올리는 서류가 이미 있는 기록과 같은 거래로 보이면, 새 지출 대신 그 기록의 자료로 붙일 수 있다.
  const dupTarget = !list.some((x) => x.id === cur.id) && groupable(cur) ? findDuplicates(cur, list).find((x) => !x.approvedBy) : undefined;
  const bundleRows: [string, string][] = [
    ["영수증", cur.evidence.kind === "receipt" && cur.evidence.image ? "첨부됨 (가림 처리)" : cur.evidence.kind === "alternative" ? `대체: ${cur.evidence.altType}` : "없음"],
    ["지출", `${md(cur.date)} · ${cur.item || "항목 미입력"} · ${won(cur.amount ?? 0)}`],
    ["목적", cur.purpose || "미입력"],
    ["사업·행사", `${cur.project || "미입력"}${cur.budgetCategory ? ` · ${cur.budgetCategory}` : ""}`],
    ["결제", `${cur.paymentMethod ? PAYMENT_LABEL[cur.paymentMethod] : "미입력"}${cur.payer ? ` · ${cur.payer}` : ""}${cur.reimbursement === "needed" ? " · 환급 필요" : ""}`],
    ["책임", `제출 ${SUBMITTER} · 승인 전`],
  ];

  /** 사진 위에 가림 상자를 그리는 판. 영수증 가리기와 자료 붙이기가 함께 쓴다. */
  const maskPad = raw ? <>
        <MaskBoard src={raw} boxes={boxes} onAdd={(box) => setBoxes((bs) => [...bs, box])} />
        <HStack gap={2}>
          <Sub label="가림 상자 추가" onClick={() => setBoxes((bs) => [...bs, { x: 0.1, y: 0.45, w: 0.8, h: 0.06 }])} />
          <Sub label="되돌리기" isDisabled={!boxes.length} onClick={() => setBoxes((bs) => bs.slice(0, -1))} />
        </HStack>
  </> : null;

  // 링크로 받은 내용 가운데 첫 줄(항목·금액·일자)에 나오지 않는 나머지
  const prefillRest = [cur.merchant && cur.item ? cur.merchant : "", cur.purpose, cur.project, cur.budgetCategory, cur.paymentMethod ? PAYMENT_LABEL[cur.paymentMethod] : "", cur.payer].filter(Boolean).join(" · ");

  return (
    <Frame title={title[step]} side={step === "agent" && phase !== "done" ? "Liner" : undefined}>
      {err ? <Banner status="error" title={err} /> : null}

      {leaveAsk && isNew ? (
        <Card data-testid="leave-confirm">
          <VStack gap={3}>
            <Heading level={3}>적던 내용을 어떻게 할까요?</Heading>
            <Note>{`${draftLine({ expense: cur, hasPhoto: !!raw })}. 아직 저장하지 않았습니다.`}</Note>
            <Main label="나중에 이어 쓰기" onClick={quitLater} />
            <Button label="버리고 나가기" variant="destructive" width="100%" onClick={quitDrop} />
            <Sub label="계속 쓰기" onClick={() => { setErr(""); setLeaveAsk(false); }} />
          </VStack>
        </Card>
      ) : <>

      {step === "upload" ? <>
        <input ref={fileRef} id="file" type="file" accept="image/*,application/pdf,.pdf" hidden onChange={(e) => pick(e.target.files?.[0])} />
        {prefilled !== null ? (
          <VStack gap={2} data-testid="prefill">
            <Banner status="info" title={prefilled ? `링크로 받은 내용 ${prefilled}칸을 채워 두었습니다.` : "링크로 지출 추가 화면을 열었습니다."}
              description={prefilled ? "아직 저장하지 않았습니다. 영수증을 올리면 에이전트가 영수증과 견주어 바로잡고, 확정은 직접 누릅니다." : undefined} />
            {prefilled ? (
              <Card variant="muted" padding={3}>
                <VStack gap={1}>
                  <Text weight="semibold">{[cur.item || cur.merchant || "항목 없음", cur.amount != null ? won(cur.amount) : "", cur.date ? md(cur.date) : ""].filter(Boolean).join(" · ")}</Text>
                  {prefillRest ? <Text type="supporting" color="secondary">{prefillRest}</Text> : null}
                </VStack>
              </Card>
            ) : null}
            {prefilled ? <Sub label="받은 내용 확인하고 고치기" onClick={() => { setErr(""); setStep("edit"); }} /> : null}
          </VStack>
        ) : null}
        {raw
          ? <>
              <VStack className="maskwrap static"><img src={raw} alt="올린 영수증 미리보기" /></VStack>
              {pdfPage && pdfPage.total > 1 ? <Note>PDF {pdfPage.total}쪽 가운데 1쪽입니다. 이 쪽으로 지출을 기록하고, 나머지 {morePages.length}쪽은 저장한 뒤 같은 지출의 자료로 이어서 붙입니다.</Note> : null}
            </>
          : <Card variant="muted" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files?.[0]); }}>
              <EmptyState title="영수증 사진이나 PDF" description="사진이나 PDF를 끌어다 놓거나 아래에서 선택하세요." isCompact />
            </Card>}
        <HStack gap={2}>
          <Sub label={raw ? "다른 사진 선택" : "사진 선택"} onClick={() => fileRef.current?.click()} />
          <Sub label="가상 영수증 사용" onClick={useDemoReceipt} />
        </HStack>
        <Button label="영수증이 없어요" variant="ghost" onClick={() => { setCur((c) => (c.evidence.kind === "alternative" ? c : withStatus({ ...c, evidence: { kind: "alternative", altType: "이체확인증" } }))); setStep("alt"); }} />
        <TextArea id="memo" label="메모 (선택)" value={memo} placeholder="예: 간식 샀어요" onChange={(v) => setMemo(v)} />
        <VStack className="grow" />
        <Main label="다음: 가릴 부분 확인" isDisabled={!raw} onClick={() => { setErr(""); setStep("mask"); }} />
        {quit}
      </> : null}

      {step === "alt" ? <>
        {editing ? <Card variant="muted" padding={3}><Text weight="semibold">{cur.item} {won(cur.amount ?? 0)} · {md(cur.date)}</Text></Card> : null}
        <Selector id="alt-type" label="대체 자료 종류" options={ALT_OPTIONS} value={cur.evidence.altType ?? "이체확인증"}
          onChange={(v) => setCur((c) => withStatus({ ...c, evidence: { ...c.evidence, kind: "alternative", altType: v ?? "이체확인증" } }))} />
        <TextArea id="alt-reason" label="영수증이 없는 사유" value={cur.evidence.reason ?? ""} placeholder="예: 현장 현금 결제로 영수증 미발급"
          description="비워 두면 증빙 보완으로 저장되고, 검토 목록에 다음 행동이 표시됩니다."
          onChange={(v) => setCur((c) => withStatus({ ...c, evidence: { ...c.evidence, kind: "alternative", altType: c.evidence.altType ?? "이체확인증", reason: v } }))} />
        {!editing ? <TextArea id="memo-alt" label="메모" description="무엇에 얼마를 썼는지 적어 주세요." value={memo} placeholder="예: 강사 교통비 12,500원 계좌이체" onChange={(v) => setMemo(v)} /> : null}
        <VStack className="grow" />
        {editing
          ? <><Main label="저장" onClick={saveFix} /><Sub label="취소" onClick={() => go(origin)} /></>
          : <><Main label="에이전트에게 맡기기" onClick={startAgent} /><Sub label="직접 입력" onClick={() => { setErr(""); setStep("edit"); }} /><Sub label="이전" onClick={() => { setErr(""); setStep("upload"); }} />{quit}</>}
      </> : null}

      {step === "mask" && raw ? <>
        {maskPad}
        <Note>이름·카드번호·전화번호 위를 끌어서 가려 주세요. 가린 상자 {boxes.length}개. AI에는 가린 사진만 갑니다. 사진 속 글자는 자동으로 가리지 못하니 직접 확인해 주세요(PDF는 가릴 곳을 미리 제안합니다). 메모와 기록에 적은 이름·번호는 AI에 보낼 때 자동으로 지웁니다.</Note>
        <Note>AI에는 가린 사진만 보냅니다. 원본은 이 기기에 보관하고, 단체 공간을 쓰면 암호화해 등록자와 승인자만 볼 수 있습니다. 후원자에게는 가린 사진만 보입니다.</Note>
        <VStack className="grow" />
        <Main label="에이전트에게 맡기기" onClick={startAgent} />
        <Sub label="이전" onClick={() => setStep("upload")} />
        {quit}
      </> : null}

      {step === "agent" ? <>
        {steps.length > 0 || phase === "running" ? <Log items={steps} running={phase === "running"} /> : null}
        {phase === "running" ? <><VStack className="grow" />{quit}</> : null}

        {phase === "ask" ? <>
          {questions.map((q) => (
            <Card key={q.field} data-testid="question">
              <VStack gap={3}><Heading level={3}>{q.text}</Heading>{askControl(q.field)}</VStack>
            </Card>
          ))}
          <Note>에이전트가 스스로 알 수 없는 것만 여쭙니다. 비워 두고 넘어가도 됩니다.</Note>
          <VStack className="grow" />
          <Main label="답하고 계속" onClick={() => callAgent(cur, { resume: true })} />
          <Sub label="직접 입력으로 전환" onClick={() => setStep("edit")} />
          {quit}
        </> : null}

        {phase === "done" ? <>
          <TextArea id="f-summary" label="한 줄 요약" description={ai("summary")} value={cur.summary} onChange={(v) => set("summary", v)} />
          <Card padding={3} data-testid="bundle">
            <List hasDividers edge="flush" density="compact">
              {bundleRows.map(([k, v]) => <ListItem key={k} label={<Text color="secondary">{k}</Text>} endContent={<Text hasTabularNumbers>{v}</Text>} />)}
            </List>
          </Card>
          {openItems(cur).filter((o) => o.code !== "approval" && o.text !== "내용 확인 후 확정").map((o) => <Banner key={o.code} status="warning" title={`확인할 항목: ${o.text}`} />)}
          {guide.checklist.length > 0 ? (
            <Card>
              <VStack gap={2}>
                <Heading level={3}>확인할 자료</Heading>
                <List hasDividers edge="flush">
                  {guide.checklist.map((c, i) => {
                    const n = guide.sources.findIndex((s) => s.url === c.sourceUrl);
                    const s = guide.sources[n];
                    return (
                      <ListItem key={i} data-testid="check" align="start" label={<Text>{c.text}</Text>}
                        description={s ? <Text type="supporting" color="secondary">{`${s.title} · ${s.hostname} · ${s.date ?? "날짜 미상"}`}</Text> : undefined}
                        endContent={<Button label={`출처 ${n + 1}`} size="sm" variant="ghost" href={c.sourceUrl} target="_blank" rel="noreferrer" />} />
                    );
                  })}
                </List>
              </VStack>
            </Card>
          ) : <Note>이 지출에 연결할 공개 지침은 찾지 못했습니다. 교부 조건 문서를 직접 확인해 주세요.</Note>}
          <Note>판정이 아니라 안내입니다. 내용을 확인하고 확정하는 것은 담당자입니다.</Note>
          <DupBanner e={cur} list={list} />
          {dupTarget ? <Sub label="기존 기록에 자료로 붙이기" onClick={() => attachToExisting(dupTarget)} /> : null}
          <Main label="내용 확정" onClick={confirm} />
          <Sub label="수정" onClick={() => setStep("edit")} />
          {quit}
        </> : null}

        {phase === "error" ? <>
          <VStack className="grow" />
          <HStack gap={2}>
            <Sub label="다시 시도" onClick={startAgent} />
            <Main label="직접 입력으로 계속" onClick={() => { setErr(""); setStep("edit"); }} />
          </HStack>
          {quit}
        </> : null}
      </> : null}

      {step === "edit" ? <>
        {stored ? (
          <Card variant="muted" padding={3} data-testid="edit-existing">
            <VStack gap={1}>
              <Text weight="semibold" hasTabularNumbers>{stored.item || "항목 미입력"} {won(stored.amount ?? 0)} · {md(stored.date)}</Text>
              <Text type="supporting" color="secondary">저장된 기록을 고칩니다. "내용 확정"을 누르기 전에는 바뀌지 않습니다.</Text>
            </VStack>
          </Card>
        ) : null}
        {isNew && cur.evidence.kind === "receipt" && cur.evidence.image ? <Note>영수증 사진이 붙어 있습니다 (가림 처리).</Note> : null}
        {dateField}
        {amountField}
        {text("merchant", "가맹점")}
        {text("item", "항목", "예: 행사 다과")}
        {payField}
        {text("project", "사업·행사", DEMO_PROJECT)}
        {text("purpose", "목적", "무엇을 위해 썼나요?")}
        {text("budgetCategory", "예산 항목", "아래에서 고르거나 직접 적으세요")}
        {catChips}
        <Card><VStack gap={3}><Heading level={3}>누가 결제했고, 환급이 필요한가요?</Heading>{reimbField}</VStack></Card>
        <TextArea id="f-summary-edit" label="한 줄 요약" description="비워 두면 자동으로 작성합니다." value={cur.summary} onChange={(v) => set("summary", v)} />
        <DupBanner e={cur} list={list} />
        <Main label="내용 확정" onClick={confirm} />
        {phase === "done" ? <Sub label="증빙 묶음으로 돌아가기" onClick={() => setStep("agent")} /> : null}
        {quit}
        {stored ? <Sub label="취소" onClick={() => { setErr(""); go(origin); }} /> : null}
      </> : null}

      {step === "saved" ? <>
        <Banner status="success" title={`저장했습니다. ${cur.status === "needs_evidence" ? "증빙 보완이 필요합니다." : cur.status === "draft" ? "필수 정보를 마저 채워 주세요." : "승인자 확인을 기다립니다."}`} />
        <Card data-testid="saved-line">
          <VStack gap={1.5}>
            <Text weight="semibold" hasTabularNumbers>{md(cur.date)} · {cur.item} · {won(cur.amount ?? 0)}</Text>
            <HStack gap={2} align="center" wrap="wrap">
              <Text color="secondary">{cur.paymentMethod ? PAYMENT_LABEL[cur.paymentMethod] : "결제 미입력"} · {cur.evidence.kind === "receipt" ? "영수증 첨부" : cur.evidence.kind === "alternative" ? "대체 증빙" : "증빙 없음"}</Text>
              <Token label={STATUS_LABEL[cur.status]} color={STATUS_COLOR[cur.status]} size="sm" />
            </HStack>
          </VStack>
        </Card>
        {openItems(cur).length > 0 ? (
          <Card><VStack gap={1.5}><Heading level={3}>남은 확인</Heading>{openItems(cur).map((o) => <Text key={o.code}>· {o.text}</Text>)}</VStack></Card>
        ) : null}
        <VStack className="grow" />
        <Main label="검토 목록 보기" onClick={() => go("review")} />
        {morePages.length ? <Sub label={`PDF의 나머지 ${morePages.length}쪽 붙이기`} onClick={() => attachRestOfPdf(cur)} /> : null}
        <Sub label="거래명세서 등 자료 붙이기" onClick={() => startAttach(cur)} />
        <Sub label="지출 하나 더 추가" onClick={startAdd} />
      </> : null}

      {step === "attach" ? <>
        <Card variant="muted" padding={3}><Text weight="semibold" hasTabularNumbers>{md(cur.date)} · {cur.item || "항목 미입력"} · {won(cur.amount ?? 0)}</Text></Card>
        {toast ? <Banner status="success" title={toast} /> : null}
        <Note>이 지출과 한 거래인 자료를 붙입니다. 새 지출이 생기지 않고, 영수증과 함께 한 건으로 묶입니다.</Note>
        {pdfPage && pdfPage.total > 1 ? <Note>PDF {pdfPage.total}쪽 가운데 {pdfPage.no}쪽입니다. 쪽마다 가릴 곳을 확인하고 붙입니다.</Note> : null}
        <Selector id="att-label" label="자료 종류" options={ATTACH_OPTIONS} value={attLabel} onChange={(v) => setAttLabel(v || ATTACH_LABELS[0])} />
        <input ref={fileRef} id="att-file" type="file" accept="image/*,application/pdf,.pdf" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
        {raw ? <>
          {maskPad}
          <Note>이름·주소·전화번호 위를 끌어서 가려 주세요. 가린 상자 {boxes.length}개. 후원자에게는 가린 사진만 보이고, 원본은 등록자와 승인자만 봅니다. 이 자료는 AI에 보내지 않습니다.</Note>
        </> : (
          <Card variant="muted" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files?.[0]); }}>
            <EmptyState title="자료 사진이나 PDF" description="거래명세서나 주문내역의 PDF, 찍은 사진, 화면을 캡처한 그림을 선택하세요." isCompact />
          </Card>
        )}
        <Sub label={raw ? "다른 사진 선택" : "사진 선택"} onClick={() => fileRef.current?.click()} />
        <VStack className="grow" />
        <Main label="이 지출에 붙이기" isDisabled={!raw} onClick={saveAttach} />
        <Button label={morePages.length || (pdfPage && pdfPage.no > 1) ? "나머지 쪽은 붙이지 않기" : "그만두기"} variant="ghost" width="100%" onClick={() => { setRaw(null); setMorePages([]); setPdfPage(null); go(origin.view === "add" ? { view: "detail", id: cur.id } : origin); }} />
      </> : null}
      </>}
    </Frame>
  );
}
