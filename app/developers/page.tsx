// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 개발자 안내 (/developers). 다른 서비스에서 이 에이전트를 AG-UI로 부르는 방법과 예제,
 * 그리고 브라우저에서 바로 실행해 이벤트를 확인하는 실행기.
 */
"use client";

import { HttpAgent } from "@ag-ui/client";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Table } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { VStack } from "@astryxdesign/core/VStack";
import { useEffect, useState } from "react";
import { prefillHash } from "@/lib/prefill";
import { LegalLinks } from "../legal";
import { SystemMap } from "../system-map";

const P = ({ children }: { children: React.ReactNode }) => <Text display="block">{children}</Text>;
const Note = ({ children }: { children: React.ReactNode }) => <Text type="supporting" color="secondary" display="block">{children}</Text>;

const addLink = (base: string) => `${base}/app${prefillHash({ date: "2026-11-18", amount: 26400, item: "행사 다과", merchant: "다온마트", paymentMethod: "personal", payer: "김총무" })}`;

const quickStart = (base: string) => `import { HttpAgent } from "@ag-ui/client";

// 1. 에이전트에 연결한다
const agent = new HttpAgent({ url: "${base}/api/agent/expense" });

// 2. 상태(기록)와 사용자 메시지를 넣는다
agent.setState({ record: {}, evidence: { kind: "none" }, history: [] });
agent.addMessage({
  id: crypto.randomUUID(),
  role: "user",
  content: "11월 18일 워크숍 다과 26,400원 개인 카드로 결제",
});

// 3. 실행한다. 이벤트가 오는 대로 콜백이 불린다
await agent.runAgent(
  { tools: [], context: [{ description: "단체 이름", value: "다온 나눔모임" }] },
  {
    onActivitySnapshotEvent: ({ event }) => console.log("진행:", event.content.label),
    onRunErrorEvent: ({ event }) => console.error(event.message),
  },
);

// 4. 결과는 상태에 들어 있다
console.log(agent.state.record);    // { amount: 26400, item: "워크숍 다과", ... }
console.log(agent.state.summary);   // 두 문장 요약
console.log(agent.state.checklist); // [{ text, sourceUrl }]`;

const withImage = `// 영수증 사진은 user 메시지의 image 파트로 보낸다 (base64, PNG·JPEG·WEBP, 5MB 이하)
agent.addMessage({
  id: crypto.randomUUID(),
  role: "user",
  content: [
    { type: "text", text: "간식 샀어요" },
    { type: "image", source: { type: "data", mimeType: "image/jpeg", value: base64 } },
  ],
});
agent.setState({ record: {}, evidence: { kind: "receipt", hasImage: true }, history: [] });`;

const askUser = `// 1. 질문 도구를 선언해서 보낸다. 선언하지 않으면 에이전트는 묻지 않고 끝까지 진행한다
const ASK_USER = {
  name: "ask_user",
  description: "에이전트가 스스로 알 수 없는 정보를 사용자에게 묻는다",
  parameters: { type: "object", properties: { questions: { type: "array" } }, required: ["questions"] },
};
let pending = [];
await agent.runAgent({ tools: [ASK_USER] }, {
  onRunFinishedEvent: (p) => { if (p.outcome === "success") pending = p.pendingToolCallIds; },
});

// 2. 답을 기다리는 호출이 있으면 질문을 꺼내 화면에 보여 준다
const calls = agent.messages.flatMap((m) => (m.role === "assistant" ? m.toolCalls ?? [] : []));
const { questions } = JSON.parse(calls.find((c) => c.id === pending[0]).function.arguments);
// questions: [{ field: "purpose", text: "무엇을 위해 사셨나요?" }, ...]

// 3. 답을 tool 메시지로 붙이고, 상태에도 반영한 뒤 다시 실행한다
const answers = { purpose: "워크숍 다과 구매", payer: "김다온", reimbursement: "needed" };
agent.setState({ ...agent.state, record: { ...agent.state.record, ...answers }, locked: Object.keys(answers) });
agent.addMessage({ id: crypto.randomUUID(), role: "tool", toolCallId: pending[0], content: JSON.stringify({ answers }) });
await agent.runAgent({ tools: [ASK_USER] });`;

const curl = (base: string) => `curl -N ${base}/api/agent/expense \\
  -H "Content-Type: application/json" -H "Accept: text/event-stream" \\
  -d '{"threadId":"t1","runId":"r1","tools":[],"context":[],
       "messages":[{"id":"u1","role":"user","content":"11월 18일 워크숍 다과 26,400원 개인 카드로 결제"}],
       "state":{"record":{},"evidence":{"kind":"none"}}}'`;

const closeAgent = (base: string) => `const agent = new HttpAgent({
  url: "${base}/api/agent/close",
  initialState: { project: "자원봉사자 워크숍", records }, // records: 지출 기록 배열
});
agent.addMessage({ id: crypto.randomUUID(), role: "user", content: "정산 마감 전 점검을 해 주세요." });
await agent.runAgent({ tools: [] });
console.log(agent.state.briefing);  // 대표에게 줄 브리핑
console.log(agent.state.requests);  // [{ id, item, amount, to, message }] 보완 요청 문안 초안`;

const events: { type: string; when: string }[] = [
  { type: "RUN_STARTED", when: "실행 시작. protocolVersion \"1.0\"" },
  { type: "STATE_SNAPSHOT", when: "기준 상태. 보낸 state를 정리한 것" },
  { type: "TOOL_CALL_START / ARGS / END", when: "에이전트가 고른 도구와 인자" },
  { type: "TOOL_CALL_RESULT", when: "서버가 실행한 도구의 결과. ask_user에는 오지 않는다" },
  { type: "ACTIVITY_SNAPSHOT", when: "사람이 읽을 진행 단계. content: { tool, label, detail }" },
  { type: "STATE_DELTA", when: "기록 변경 (JSON Patch). 공식 클라이언트가 state에 자동 반영" },
  { type: "TEXT_MESSAGE_START / CONTENT / END", when: "요약 또는 브리핑 문장" },
  { type: "RUN_FINISHED", when: "정상 종료. 답을 기다리는 호출이 있으면 outcome.pendingToolCallIds" },
  { type: "RUN_ERROR", when: "실행 중 오류. message는 사용자에게 보여 줄 수 있는 한국어 문장" },
];
const stateRows: { key: string; who: string; desc: string }[] = [
  { key: "record", who: "양쪽", desc: "지출 기록. date(YYYY-MM-DD), amount(원), merchant, item, paymentMethod(org_card·transfer·personal·cash), purpose, project, budgetCategory, payer, reimbursement(needed·not_needed)" },
  { key: "locked", who: "클라이언트", desc: "사람이 직접 넣은 필드 이름 목록. 에이전트가 덮어쓰지 못한다" },
  { key: "evidence", who: "클라이언트", desc: "{ kind: receipt·alternative·none, hasImage, hasReason }" },
  { key: "history", who: "클라이언트", desc: "지난 기록 요약 [{ project, item, budgetCategory, paymentMethod, amount, date }]. 사업명·예산 항목 추정에 쓴다" },
  { key: "aiFields", who: "에이전트", desc: "에이전트가 채운 필드 이름 목록" },
  { key: "summary, checklist, sources", who: "에이전트", desc: "요약, 확인할 자료 [{ text, sourceUrl }], 검색 출처 목록" },
  { key: "searches, asks", who: "에이전트", desc: "검색·질문 횟수. 다음 실행에 그대로 돌려보내야 한도가 유지된다" },
];

/** CLI: 받아서 처음 돌리기 */
const cliStart = `git clone https://github.com/happydeveloper/open-receipt.git
cd open-receipt && npm install            # Node 22 이상

npm run cli -- init --org "다온 나눔모임" --name "김총무" --project "자원봉사자 워크숍"
npm run cli -- group create               # 단체 공간을 만들고 초대 링크를 보여 줍니다
npm run cli -- --help                     # 명령 목록. 명령마다 --help에 예시가 있습니다`;
/** CLI: 행사 영수증을 한꺼번에 올려 마감과 후원자 공유까지 */
const cliBulk = `# 1. 폴더의 영수증을 두 장씩 에이전트에 맡겨 초안으로 (가릴 자리는 0~1 비율: x,y,너비,높이)
npm run cli -- upload ./영수증 --memo "11월 워크숍" --mask 0,0.78,1,0.12

# 2. 초안을 확인하고 확정 → 승인자 기기에서 승인
npm run cli -- list --status draft
npm run cli -- confirm --all-drafts
npm run cli -- approve --all-pending

# 3. 다른 결제자에게: 초대 링크, 또는 내용이 채워진 지출 추가 링크
npm run cli -- share invite
npm run cli -- share add-link --date 2026-12-01 --amount 9000 --item 생수 --payment personal

# 4. 마감 점검 → 사업 마감 → 후원자용 보기
npm run cli -- close check
npm run cli -- close
npm run cli -- sponsor on`;
/** CLI: 다른 프로그램이 읽는 출력 */
const cliJson = `npm run cli -- upload ./영수증 --json > result.ndjson ; echo "exit=$?"
# 한 줄에 한 건, 마지막 줄은 요약. 안내와 경고는 표준 오류로 갑니다.
# 종료 코드: 0 성공 · 1 일부 실패 · 2 사용법 오류 · 3 서버·네트워크 · 4 잠금·권한으로 막힘`;

export default function DevelopersPage() {
  const [base, setBase] = useState("https://open-receipt.org");
  const [memo, setMemo] = useState("11월 18일 워크숍 다과 26,400원 개인 카드로 결제");
  const [log, setLog] = useState<string[]>([]);
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => setBase(window.location.origin), []);

  async function tryIt() {
    setBusy(true); setLog([]); setResult(""); setErr("");
    const agent = new HttpAgent({ url: "/api/agent/expense", initialState: { record: {}, evidence: { kind: "none" }, history: [] } });
    agent.addMessage({ id: crypto.randomUUID(), role: "user", content: memo } as any);
    let failure = "";
    try {
      await agent.runAgent({ tools: [] }, {
        onEvent: ({ event }) => {
          const e = event as any;
          const extra = e.type === "ACTIVITY_SNAPSHOT" ? ` · ${e.content?.label}` : e.type === "TOOL_CALL_START" ? ` · ${e.toolCallName}` : e.type === "TEXT_MESSAGE_CONTENT" ? ` · ${String(e.delta).slice(0, 60)}` : "";
          setLog((l) => [...l, `${e.type}${extra}`]);
        },
        onRunErrorEvent: ({ event }) => { failure = event.message; },
      });
    } catch { if (!failure) failure = "에이전트를 실행하지 못했습니다."; }
    if (failure) setErr(failure);
    else {
      const st = agent.state as any;
      setResult(JSON.stringify({ record: st.record, summary: st.summary, checklist: st.checklist }, null, 2));
    }
    setBusy(false);
  }

  return (
    <VStack as="main" className="app" gap={0} maxWidth={900}>
      <HStack as="header" className="app-bar" justify="between" align="center" paddingInline={4} paddingBlock={3} gap={2}>
        <Heading level={1}>개발자 안내</Heading>
        <Button label="열린영수증 열기" size="sm" href="/app" />
      </HStack>
      <VStack gap={4} padding={4}>
        <VStack gap={2}>
          <Heading level={2}>열린영수증 에이전트를 내 서비스에서 부르기</Heading>
          <P>열린영수증의 두 에이전트는 AG-UI 프로토콜 1.0으로 열려 있습니다. AG-UI를 지원하는 클라이언트라면 이 웹앱과 똑같은 방식으로 에이전트를 부를 수 있습니다. 다른 웹앱, 사내 도구, 메신저 봇의 서버에서 영수증 정리와 마감 점검을 그대로 쓸 수 있습니다.</P>
          <Note>이 웹앱의 화면도 아래 예제와 같은 공식 클라이언트(@ag-ui/client의 HttpAgent)로 에이전트를 부릅니다.</Note>
        </VStack>

        <VStack gap={2} id="system">
          <Heading level={2}>시스템 한눈에 보기</Heading>
          <P>코드를 읽기 전에 세 장의 그림으로 전체를 잡을 수 있습니다. Job Flow는 누가 무엇을 하고 어디서 처리하는지, Navigation은 화면과 화면 사이의 이동, State는 객체마다 어떤 상태가 있고 무엇이 상태를 바꾸는지를 보여 줍니다.</P>
          <Note>그림은 lib/system-map.ts 한 파일에서 그리고, 같은 파일을 테스트가 실제 코드와 견줍니다. 코드가 그림과 달라지면 테스트가 실패합니다. 이벤트별 시나리오 전체는 저장소의 tests/SCENARIOS.md에 있습니다.</Note>
        </VStack>
        <SystemMap />

        <Heading level={2}>1. 엔드포인트</Heading>
        <VStack className="scroll-x wide-table">
          <Table
            idKey="url"
            data={[
              { url: `${base}/api/agent/expense`, agent: "지출 에이전트", does: "영수증·메모에서 기록을 채우고, 모르는 것은 묻고, 공개 지침을 찾아 증빙 묶음을 완성" },
              { url: `${base}/api/agent/close`, agent: "마감 점검 에이전트", does: "기록 전체를 훑어 브리핑과 건별 보완 요청 문안 초안 작성" },
              { url: `${base}/api/agent/return`, agent: "되돌림 근거 에이전트", does: "승인하는 사람이 되돌리며 적은 사유와 관련된 공개 지침을 찾아 출처와 함께 붙임 (state.reason 필요)" },
              { url: `${base}/api/agent/group`, agent: "묶음 에이전트", does: "따로 올라온 서류 가운데 같은 거래의 것(카드영수증, 거래명세서, 주문 화면)을 찾아 묶음을 제안" },
            ]}
            columns={[{ key: "agent", header: "에이전트" }, { key: "url", header: "주소 (POST)", renderCell: (x) => <Text type="code">{x.url}</Text> }, { key: "does", header: "하는 일" }]}
          />
        </VStack>
        <Note>요청 본문은 AG-UI의 RunAgentInput(JSON)이고 응답은 text/event-stream입니다. 필수 필드는 threadId, runId, messages이며 공식 클라이언트가 자동으로 채웁니다. 다른 출처의 브라우저에서도 부를 수 있도록 CORS를 열어 두었습니다.</Note>

        <Heading level={2}>2. 빠른 시작</Heading>
        <CodeBlock language="bash" code="npm install @ag-ui/client" />
        <CodeBlock language="typescript" title="지출 에이전트 부르기" code={quickStart(base)} />
        <CodeBlock language="typescript" title="영수증 사진 보내기" code={withImage} />

        <Heading level={2}>3. 상태(state) 구조</Heading>
        <P>에이전트와 화면은 state를 함께 봅니다. 서버는 실행 사이에 아무것도 저장하지 않으므로, 이어서 실행할 때는 직전 실행의 state와 messages를 그대로 다시 보내야 합니다. 공식 클라이언트는 이를 자동으로 합니다.</P>
        <VStack className="scroll-x wide-table">
          <Table idKey="key" verticalAlign="top" data={stateRows}
            columns={[{ key: "key", header: "필드", renderCell: (x) => <Text type="code">{x.key}</Text> }, { key: "who", header: "쓰는 쪽" }, { key: "desc", header: "내용" }]} />
        </VStack>
        <Note>단체 이름, 지원기관처럼 검색에 참고할 정보는 context 배열 [{"{"} description, value {"}"}]로 보냅니다.</Note>

        <Heading level={2}>4. 사용자에게 묻기 (프런트엔드 도구)</Heading>
        <P>에이전트가 목적이나 환급 여부처럼 스스로 알 수 없는 것을 물을 때는 AG-UI의 프런트엔드 도구 방식을 씁니다. 화면이 ask_user 도구를 선언해 보내면, 에이전트는 그 도구를 호출한 채 실행을 끝내고, 화면이 답을 tool 메시지로 붙여 다시 실행합니다.</P>
        <CodeBlock language="typescript" title="질문 받고 답하기" code={askUser} />

        <Heading level={2}>5. 마감 점검 에이전트</Heading>
        <CodeBlock language="typescript" code={closeAgent(base)} />

        <Heading level={2}>6. 이벤트</Heading>
        <Table idKey="type" verticalAlign="top" data={events}
          columns={[{ key: "type", header: "이벤트", renderCell: (x) => <Text type="code">{x.type}</Text> }, { key: "when", header: "언제, 무엇을" }]} />
        <Note>실행 전 오류(형식 오류, 허용되지 않는 이미지)는 스트림 없이 HTTP 400으로 돌아옵니다.</Note>

        <Heading level={2}>7. 클라이언트 없이 직접 호출</Heading>
        <CodeBlock language="bash" code={curl(base)} />

        <Heading level={2}>8. 직접 해 보기</Heading>
        <Card>
          <VStack gap={3}>
            <Note>아래 문장을 지출 에이전트에 보내고, 돌아오는 이벤트와 결과 상태를 그대로 보여 줍니다. 질문 도구 없이 실행하므로 에이전트는 묻지 않고 끝까지 진행합니다.</Note>
            <TextArea id="try-memo" label="사용자 메시지" value={memo} onChange={setMemo} />
            <Button label={busy ? "실행하는 중…" : "실행"} variant="primary" isDisabled={busy || !memo.trim()} onClick={tryIt} />
            {err ? <Banner status="error" title={err} /> : null}
            {log.length ? <CodeBlock language="plaintext" title="받은 이벤트" code={log.join("\n")} maxHeight={280} hasCopyButton={false} /> : null}
            {result ? <CodeBlock language="json" title="실행 후 agent.state" code={result} maxHeight={320} /> : null}
          </VStack>
        </Card>

        <Heading level={2}>9. 한도와 주의할 점</Heading>
        <Table idKey="k" verticalAlign="top"
          data={[
            { k: "한 번 실행의 한도", v: "모델 호출 10회, 검색 3회, 질문 2회, 최대 120초" },
            { k: "이미지", v: "PNG·JPEG·WEBP, 장당 5MB 이하, base64 데이터로 전송. 개인정보는 보내기 전에 가려 주세요" },
            { k: "에이전트가 하지 않는 일", v: "승인, 환급 결정, 메시지 발송, 적법 여부 판정. 그런 도구가 없습니다" },
            { k: "인증", v: "현재 인증이 없는 시연용 공개 엔드포인트입니다. 호출마다 운영자의 Liner 크레딧이 쓰이므로 실서비스에 붙이려면 저장소를 받아 자신의 키로 직접 배포하세요" },
            { k: "호출 제한", v: "한 주소에서 10분에 80번, 하루 400번까지. 넘으면 429와 Retry-After 헤더로 응답합니다. 전체 호출이 하루 한도를 넘어도 429입니다" },
            { k: "프로토콜 버전", v: "AG-UI 1.0. 공식 @ag-ui/client 1.0.x로 왕복 테스트했습니다" },
          ]}
          columns={[{ key: "k", header: "항목" }, { key: "v", header: "내용" }]} />

        <Heading level={2} id="add-link">10. 주소로 지출 추가 화면 열기</Heading>
        <P>에이전트를 부르지 않고, 주소 하나로 내용이 채워진 지출 추가 화면을 열 수 있습니다. 웹 브라우저를 다루는 AI 비서나 다른 도구가 지출을 넘겨줄 때 씁니다. 링크는 화면을 채울 뿐 저장하지 않습니다. 영수증을 올리고 확정하는 것은 사람입니다.</P>
        <CodeBlock language="plaintext" title="예" code={addLink(base)} />
        <Table idKey="k" verticalAlign="top"
          data={[
            { k: "date", v: "일자. 2026-11-18 (2026.11.18, 20261118도 받습니다)" },
            { k: "amount", v: "금액(원). 26400 또는 26,400원. 0과 음수(환불)는 받지 않습니다" },
            { k: "item, merchant, purpose", v: "항목, 가맹점, 목적. 칸마다 100자까지" },
            { k: "project, category", v: "사업·행사 이름, 예산 항목" },
            { k: "pay", v: "결제 방식. org_card(조직카드), transfer(계좌이체), personal(개인 선결제), cash(현금). 한국어 이름도 받습니다" },
            { k: "payer", v: "결제한 사람" },
            { k: "memo", v: "메모. 300자까지. 에이전트에게 함께 전해집니다" },
          ]}
          columns={[{ key: "k", header: "이름", renderCell: (x) => <Text type="code">{x.k}</Text> }, { key: "v", header: "내용" }]} />
        <Note>내용은 주소의 # 뒤에 둡니다. # 뒤는 서버로 전송되지 않아 접속 기록에 남지 않습니다. 값은 URL 인코딩하고, 쓸 수 없는 값은 그 칸만 버립니다. 받은 값은 초안으로 표시되어, 영수증을 올리면 에이전트가 영수증대로 바로잡을 수 있습니다. 내용 없이 /app#add만 열면 빈 지출 추가 화면이 열립니다.</Note>

        <Heading level={2} id="cli">11. 명령줄(CLI)로 쓰기</Heading>
        <P>화면 없이 터미널에서 같은 일을 합니다. CLI는 "화면 없는 기기 하나"로 동작해, 웹 앱을 쓰는 사람과 같은 단체 공간에서 섞여 쓸 수 있습니다. 기록은 내 컴퓨터의 폴더에 있고, 서버에는 웹 앱과 똑같이 암호문만 갑니다. 영수증 수십 장을 한꺼번에 올리거나, 다른 프로그램에서 정산을 자동으로 이어 붙일 때 씁니다.</P>
        <CodeBlock language="bash" title="받아서 시작하기" code={cliStart} />
        <CodeBlock language="bash" title="행사 영수증을 한꺼번에 올려 마감과 후원자 공유까지" code={cliBulk} />
        <Table idKey="k" verticalAlign="top"
          data={[
            { k: "init · group create | join | status | invite | leave · sync", v: "기기를 시작하고, 단체 공간을 만들거나 초대 링크로 참여합니다. 참여 전에 링크와 암호를 확인하고, 없는 공간은 만들지 않습니다" },
            { k: "upload <파일|폴더>…", v: "영수증 사진 여러 장을 에이전트에 맡겨 초안으로 저장합니다. 이미 올린 사진은 내용으로 알아보고 건너뛰어, 끊겨도 다시 실행하면 이어 갑니다. 한 장이 실패해도 나머지는 계속하고, 호출 제한에 걸리면 기다렸다 다시 합니다" },
            { k: "add · list · show · confirm · approve · return · delete", v: "직접 입력, 목록과 상세, 확정, 승인, 사유를 적어 되돌리기, 삭제. 승인 규칙과 마감 잠금은 웹 앱과 같습니다" },
            { k: "share invite | add-link | report", v: "초대 링크, 다른 결제자에게 보낼 지출 추가 링크, 결산보고서 공유 링크" },
            { k: "close check · close · reopen · sponsor on | off | link", v: "마감 점검 에이전트, 사업 마감과 풀기, 후원자용 보기 켜고 끄기" },
            { k: "report · backup export", v: "결산보고서(CSV)와 변조 확인용 지문, 웹 앱이 읽는 백업 파일" },
          ]}
          columns={[{ key: "k", header: "명령", renderCell: (x) => <Text type="code">{x.k}</Text> }, { key: "v", header: "하는 일" }]} />
        <CodeBlock language="bash" title="다른 프로그램에서 쓰기 (--json)" code={cliJson} />
        <Note>AI에는 가린 사본만 갑니다. 가릴 자리는 --mask 좌표나 사진 옆의 .mask.json 파일로 정하고, 원본은 이 컴퓨터에만 남습니다. 저장 위치는 ~/.open-receipt이고 단체 공간의 열쇠가 그 안에 있으니 폴더를 남과 나누지 마세요. 기본 서버는 open-receipt.org이며 --server로 직접 띄운 서버를 가리킬 수 있습니다. PDF와 아이폰 HEIC 사진은 아직 읽지 못합니다. 전체 설명은 저장소의 docs/CLI.md에 있습니다.</Note>
        <Heading level={3}>In English</Heading>
        <P>The command-line tool is a headless device: it joins the same shared space as people using the web app, keeps records in a folder on your computer, and sends only ciphertext to the server. Use it to upload dozens of receipts at once or to drive settlement from another program. Clone the repository, run <Text type="code">npm install</Text>, then <Text type="code">npm run cli -- --help</Text>. The commands above work as written: <Text type="code">upload</Text> sends receipts to the agent as drafts (masked copies only, resumable, skips photos already uploaded), <Text type="code">share</Text> makes invite, add-expense and report links, <Text type="code">close</Text> runs the pre-close check and closes a project, and <Text type="code">sponsor on</Text> opens the read-only sponsor view. Add <Text type="code">--json</Text> for one JSON object per line and use the exit code (0 ok, 1 partial failure, 2 usage, 3 network, 4 locked). Messages printed by the tool are in Korean.</P>

        <Heading level={2}>12. 더 알아보기</Heading>
        <HStack gap={2} wrap="wrap">
          <Button label="AG-UI 프로토콜 문서" href="https://docs.ag-ui.com/" target="_blank" rel="noreferrer" />
          <Button label="HttpAgent 문서" href="https://docs.ag-ui.com/sdk/js/client/http-agent" target="_blank" rel="noreferrer" />
          <Button label="Liner 개발자 문서" href="https://liner.com/ko/developers/docs" target="_blank" rel="noreferrer" />
        </HStack>
      </VStack>
      <LegalLinks />
    </VStack>
  );
}
