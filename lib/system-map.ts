/**
 * 제품 구조도: 잡플로우, 화면 이동(네비게이션), 객체별 상태도.
 *
 * 이 파일 하나가 세 곳에서 쓰인다.
 * - 개발자 안내 페이지와 소개 페이지가 그림으로 그린다 (app/system-map.tsx).
 * - 테스트가 이 모델을 실제 코드와 견준다 (tests/machines.test.ts, e2e/system.spec.ts).
 * - 테스트 시나리오 문서를 여기서 만든다 (tests/SCENARIOS.md).
 *
 * 그림과 테스트가 같은 데이터를 보므로, 코드가 바뀌어 모델과 어긋나면 테스트가 실패한다.
 */

export type DiagramType = "jobflow" | "navigation" | "state";
export type NodeKind =
  // 잡플로우
  | "event" | "method" | "return" | "message"
  // 네비게이션
  | "screen" | "api" | "process" | "data"
  // 상태도 ("process"와 "event"는 위와 이름을 함께 쓴다)
  | "start" | "state" | "end";

export interface DNode {
  id: string;
  label: string;
  kind: NodeKind;
  /** 격자 위치. 잡플로우에서는 col이 곧 레인(오브젝트)이다. */
  col: number;
  row: number;
  /** 표에 함께 보여 줄 설명 */
  note?: string;
}
/** 상태를 바꾸는 이벤트 하나. */
export interface Ev {
  id: string;
  label: string;
}
export type Route = "auto" | "arc" | "arc-down" | "slant" | "hv" | "vh";
export interface DEdge {
  id: string;
  from: string;
  to: string;
  /** 그림에 쓰는 짧은 이름. 없으면 이벤트 이름을 이어 붙인다. */
  label?: string;
  /** 상태도: 이 전이를 일으키는 이벤트 (여러 개일 수 있다) */
  events?: Ev[];
  /** 네비게이션: 눌러야 하는 버튼의 정확한 이름 */
  action?: string;
  /** 네비게이션: 되돌아가는 버튼의 이름. 있으면 양쪽 화살표로 그린다. */
  back?: string;
  tone?: "ok" | "error";
  dashed?: boolean;
  route?: Route;
  /** 비스듬한 선에서 이름표를 둘 자리 (0은 시작, 1은 끝) */
  labelAt?: number;
}
export interface Diagram {
  id: string;
  type: DiagramType;
  title: string;
  /** 무엇의 그림인지 한두 문장 */
  summary: string;
  /** 상태도: 이 객체가 사는 곳 (파일·함수) */
  source?: string;
  /** 잡플로우: 레인 이름 */
  lanes?: string[];
  nodes: DNode[];
  edges: DEdge[];
}

const n = (id: string, label: string, kind: NodeKind, col: number, row: number, note?: string): DNode => ({ id, label, kind, col, row, note });
const ev = (id: string, label: string): Ev => ({ id, label });

/* ================= 잡플로우 ================= */

export const JOB_FLOW: Diagram = {
  id: "job-flow",
  type: "jobflow",
  title: "영수증 한 장이 결산보고서가 되기까지",
  summary: "누가 무엇을 하고, 어느 쪽이 처리해 무엇을 돌려주는지 순서대로 그린 그림입니다. 에이전트는 채우고 묻고 찾기만 하고, 확정과 승인은 사람이 합니다.",
  lanes: ["총무 (등록자)", "열린영수증 앱 (기기)", "에이전트 서버 (Liner)", "승인자", "후원자·지원기관"],
  nodes: [
    n("j-upload", "영수증 올리기", "event", 0, 0, "사진 한 장 또는 여러 장, 메모 한 줄"),
    n("j-mask", "민감정보 가리기", "method", 1, 0, "이름·카드번호를 가린 사진을 만든다. 원본은 기기에 둔다"),
    n("j-fill", "기록 채우기·지침 검색", "method", 2, 0, "POST /api/agent/expense. 도구: update_record, lookup_history, check_bundle, search_guidelines"),
    n("j-ask", "모르는 것만 질문", "return", 2, 1, "ask_user 도구 호출을 남긴 채 run을 끝낸다"),
    n("j-answer", "질문에 답하기", "event", 0, 1, "목적, 결제자, 환급 여부"),
    n("j-resume", "답을 받아 이어서 정리", "method", 2, 2, "같은 상태와 메시지로 다시 실행"),
    n("j-bundle", "증빙 묶음 초안", "return", 2, 3, "기록, 요약, 확인할 자료와 출처"),
    n("j-confirm", "내용 확정", "event", 0, 3, "사람만 할 수 있다. 에이전트 호출로는 바뀌지 않는다"),
    n("j-save", "저장·원장에 서명", "method", 1, 4, "상태 계산(deriveStatus), 기기 열쇠로 한 줄 서명"),
    n("j-sync", "암호화해 동기화", "message", 1, 5, "PUT /api/sync/[id]. 서버는 암호문만 가진다"),
    n("j-approve", "승인", "event", 3, 5, "단체 공간에서는 승인자 역할만, 자기 지출은 불가"),
    n("j-approve-sign", "승인 서명·동기화", "method", 1, 6, "승인자 기기의 열쇠로 서명해 올린다"),
    n("j-close", "마감 점검 요청", "event", 0, 7),
    n("j-close-run", "기록 전체 점검", "method", 2, 7, "POST /api/agent/close. 도구: list_records, inspect_record, draft_request"),
    n("j-brief", "브리핑·보완 요청 초안", "return", 2, 8, "보내는 것은 사람이 한다"),
    n("j-share", "결산보고서 공유", "event", 0, 8),
    n("j-report", "보고서·지문 만들기", "method", 1, 9, "합계, 분류, 확인할 항목, 원장 지문"),
    n("j-link", "공유 링크·후원자 보기", "message", 4, 9, "이름을 가린 보고서와 가린 영수증만"),
  ],
  edges: [
    { id: "jf-1", from: "j-upload", to: "j-mask" },
    { id: "jf-2", from: "j-mask", to: "j-fill", label: "가린 사진만" },
    { id: "jf-3", from: "j-fill", to: "j-ask", dashed: true },
    { id: "jf-4", from: "j-ask", to: "j-answer", label: "ask_user" },
    { id: "jf-5", from: "j-answer", to: "j-resume", route: "vh", label: "답" },
    { id: "jf-6", from: "j-resume", to: "j-bundle", dashed: true },
    { id: "jf-7", from: "j-bundle", to: "j-confirm", label: "사람이 확인" },
    { id: "jf-8", from: "j-confirm", to: "j-save", route: "vh" },
    { id: "jf-9", from: "j-save", to: "j-sync" },
    { id: "jf-10", from: "j-sync", to: "j-approve", label: "승인 대기" },
    { id: "jf-11", from: "j-approve", to: "j-approve-sign", route: "vh" },
    { id: "jf-12", from: "j-approve-sign", to: "j-close", route: "vh", label: "월말" },
    { id: "jf-13", from: "j-close", to: "j-close-run" },
    { id: "jf-14", from: "j-close-run", to: "j-brief", dashed: true },
    { id: "jf-15", from: "j-brief", to: "j-share" },
    { id: "jf-16", from: "j-share", to: "j-report", route: "vh" },
    { id: "jf-17", from: "j-report", to: "j-link", label: "링크" },
  ],
};

/* ================= 네비게이션 ================= */

export const NAVIGATION: Diagram = {
  id: "navigation",
  type: "navigation",
  title: "화면과 화면 사이",
  summary: "주소는 다섯 개(/, /app, /developers, /r, /v)이고, /app 안의 화면은 주소가 바뀌지 않고 상태로 바뀝니다. 화살표의 이름은 누르는 버튼입니다.",
  nodes: [
    n("landing", "소개 페이지  /", "screen", 0, 0),
    n("entry", "첫 화면 고르기", "process", 1, 0, "/app을 열 때 기기의 기록과 주소의 #join= 을 보고 정한다"),
    n("intro", "시작 화면", "screen", 2, 0, "/app, 처음 방문"),
    n("join", "단체 공간 참여", "screen", 3, 0, "/app#join=…"),
    n("developers", "개발자 안내", "screen", 0, 1, "/developers"),
    n("settings", "설정", "screen", 1, 1),
    n("list", "지출 목록", "screen", 2, 1, "/app의 중심 화면"),
    n("detail", "지출 상세", "screen", 3, 1),
    n("report", "결산보고서", "screen", 4, 1),
    n("guide", "사용 안내", "screen", 0, 2, "/guide. 역할별로 화면을 보며 따라 한다"),
    n("sync-api", "/api/sync", "api", 0, 3, "암호화한 기록·사진·후원자용 자료"),
    n("bulk", "여러 장 올리기", "screen", 1, 2),
    n("add", "지출 추가", "screen", 2, 2, "올리기 → 가리기 → 에이전트 → 확정. 상세에서는 수정과 자료 붙이기로 들어온다"),
    n("review", "검토", "screen", 3, 2),
    n("shared", "공유 보고서  /r", "screen", 4, 2, "링크의 # 뒤에 보고서가 들어 있다"),
    n("viewer", "후원자용 보기  /v", "screen", 1, 3),
    n("expense-api", "/api/agent/expense", "api", 2, 3),
    n("close-api", "/api/agent/close", "api", 3, 3),
  ],
  edges: [
    { id: "nav-open", from: "landing", to: "entry", label: "지금 써 보기", action: "지금 써 보기" },
    { id: "nav-dev", from: "landing", to: "developers", label: "개발자 안내", action: "개발자 안내 보기" },
    { id: "nav-guide", from: "landing", to: "guide", label: "사용 안내", action: "사용 안내 보기" },
    { id: "nav-first", from: "entry", to: "intro", label: "처음 방문", action: "/app 열기 (기기에 기록 없음)", tone: "ok" },
    { id: "nav-invite", from: "entry", to: "join", label: "초대 링크", action: "/app#join=… 열기", route: "arc" },
    { id: "nav-has", from: "entry", to: "list", label: "기록 있음", action: "/app 열기 (기록 있음)", tone: "ok", labelAt: 0.3 },
    { id: "nav-start", from: "intro", to: "list", label: "시작하기", action: "데모 데이터 불러오기" },
    { id: "nav-intro-again", from: "settings", to: "intro", label: "소개 다시 보기", action: "소개 다시 보기", back: "설정으로", labelAt: 0.3 },
    { id: "nav-join", from: "join", to: "list", label: "참여하기", action: "참여하기" },
    { id: "nav-settings", from: "list", to: "settings", label: "설정", action: "설정", back: "지출 목록으로" },
    { id: "nav-detail", from: "list", to: "detail", label: "기록 선택", action: "기록 한 줄", back: "지출 목록으로" },
    { id: "nav-report", from: "list", to: "report", label: "결산보고서", action: "결산보고서", back: "지출 목록으로", route: "arc" },
    { id: "nav-bulk", from: "list", to: "bulk", label: "여러 장", action: "영수증 여러 장 올리기", back: "지출 목록으로" },
    { id: "nav-add", from: "list", to: "add", label: "+ 지출 추가", action: "+ 지출 추가", back: "그만두기" },
    { id: "nav-review", from: "list", to: "review", label: "검토 목록", action: "검토 목록", back: "지출 목록으로", labelAt: 0.25 },
    { id: "nav-edit", from: "detail", to: "add", label: "수정·자료", action: "수정", labelAt: 0.25 },
    { id: "nav-saved", from: "add", to: "review", label: "검토 목록 보기", action: "검토 목록 보기" },
    { id: "nav-review-report", from: "review", to: "report", label: "보고서 보기", action: "결산보고서 보기", back: "검토 목록으로" },
    { id: "nav-settings-dev", from: "settings", to: "developers", label: "", action: "개발자 안내 (에이전트 API)" },
    { id: "nav-share", from: "report", to: "shared", label: "공유 링크", action: "공유 링크 만들기" },
    { id: "nav-space", from: "settings", to: "sync-api", label: "단체 공간", action: "단체 공간 만들기", route: "slant" },
    { id: "nav-view", from: "sync-api", to: "viewer", label: "후원자용 자료" },
    { id: "nav-agent", from: "add", to: "expense-api", label: "맡기기", action: "에이전트에게 맡기기" },
    { id: "nav-bulk-agent", from: "bulk", to: "expense-api", label: "한 장씩" },
    { id: "nav-close", from: "review", to: "close-api", label: "마감 점검", action: "마감 점검 맡기기" },
  ],
};

/* ================= 상태도 ================= */

const EXPENSE: Diagram = {
  id: "expense",
  type: "state",
  title: "지출 기록",
  source: "lib/status.ts · deriveStatus, confirmExpense, approveExpense, returnExpense, attachEvidence, detachEvidence, reopenForEdit",
  summary: "상태는 저장하는 값이 아니라 증빙 유무, 확정 여부, 승인 여부에서 매번 계산합니다. 에이전트 결과를 반영하는 것만으로는 어느 상태에서도 바뀌지 않고, 승인된 기록의 내용이나 증빙을 바꾸면 승인이 풀립니다.",
  nodes: [
    n("start", "시작", "start", 0, 0),
    n("draft", "초안", "state", 1, 0, "증빙은 있고, 확정 전이거나 필수 정보가 빠짐"),
    n("pending_approval", "승인 대기", "state", 2, 0, "확정됨, 필수 정보와 증빙이 모두 있음"),
    n("done", "완료", "state", 3, 0, "승인자가 승인함"),
    n("needs_evidence", "증빙 보완", "state", 1, 1, "영수증도 대체 증빙 사유도 없음"),
    n("unevidenced", "증빙을 모두 뗌", "event", 0, 1, "어느 상태에서나 일어난다. 승인도 풀린다"),
    n("any", "삭제", "event", 2, 2, "어느 상태에서나 일어난다"),
    n("deleted", "삭제됨", "end", 3, 2),
  ],
  edges: [
    { id: "exp-new", from: "start", to: "draft", events: [ev("create_receipt", "영수증 올림")] },
    { id: "exp-new-none", from: "start", to: "needs_evidence", events: [ev("create_none", "증빙 없이 시작")] },
    { id: "exp-attach", from: "needs_evidence", to: "draft", events: [ev("attach", "증빙 첨부 [확정 전]")] },
    { id: "exp-fix", from: "needs_evidence", to: "pending_approval", events: [ev("attach", "증빙 보완 [확정됨]")], label: "증빙 보완 [확정됨]" },
    { id: "exp-confirm", from: "draft", to: "pending_approval", events: [ev("confirm", "내용 확정 [필수 정보 있음]")], label: "내용 확정", tone: "ok" },
    { id: "exp-reopen", from: "pending_approval", to: "draft", events: [ev("edit", "수정"), ev("return", "승인자가 되돌림 [사유 있음]")], label: "수정·되돌림" },
    { id: "exp-approve", from: "pending_approval", to: "done", events: [ev("approve", "승인")], tone: "ok" },
    { id: "exp-unapprove", from: "done", to: "pending_approval", events: [ev("attach_more", "증빙 자료를 더 붙임"), ev("detach_one", "증빙 자료 하나를 뗌 [다른 증빙 남음]")], label: "자료 붙임·뗌" },
    { id: "exp-detach", from: "unevidenced", to: "needs_evidence", events: [ev("detach_all", "마지막 증빙 자료를 뗌")], label: "어디서나" },
    { id: "exp-reopen-done", from: "done", to: "draft", events: [ev("edit", "승인 뒤 수정")], route: "arc" },
    { id: "exp-delete", from: "any", to: "deleted", events: [ev("delete", "삭제")], label: "어느 상태에서나" },
  ],
};

const SYNC_DOC: Diagram = {
  id: "sync-doc",
  type: "state",
  title: "단체 공간 문서 (서버)",
  source: "lib/sync-store.ts · getDoc, putDoc",
  summary: "서버는 암호문과 버전 번호만 가집니다. 마지막으로 읽은 버전 위에만 쓸 수 있고, 덮어쓰지 않고 버전마다 새로 씁니다.",
  nodes: [
    n("start", "시작", "start", 0, 0),
    n("none", "없음 (404)", "state", 1, 0, "주소와 열쇠만 만들어진 공간"),
    n("stored", "저장됨 (버전 n)", "state", 2, 0, "첫 저장 때의 쓰기 증표만 받는다"),
  ],
  edges: [
    { id: "doc-new", from: "start", to: "none", events: [ev("create", "주소·열쇠 만들기")] },
    { id: "doc-first", from: "none", to: "stored", events: [ev("put", "첫 저장 [기준 버전 0]")], tone: "ok" },
    { id: "doc-next", from: "stored", to: "stored", events: [ev("put", "다음 저장 [기준 버전 = n]")], label: "다음 저장 → n+1", tone: "ok" },
  ],
};

const SYNC_RUN: Diagram = {
  id: "sync-run",
  type: "state",
  title: "동기화 한 번 (기기)",
  source: "lib/sync-client.ts · syncNow",
  summary: "받아서 합치고, 합친 것을 올립니다. 다른 기기가 먼저 올렸으면 다시 받아 합치며, 네 번 이어지면 그만둡니다. 실패해도 기기의 기록은 그대로입니다.",
  nodes: [
    n("start", "시작", "start", 0, 0),
    n("fetching", "받는 중", "state", 1, 0, "GET /api/sync/[id]"),
    n("saving", "올리는 중", "state", 2, 0, "PUT /api/sync/[id] (기준 버전 포함)"),
    n("synced", "맞춰짐", "end", 3, 0),
    n("failed", "실패", "end", 2, 1, "SyncError. 기록은 기기에 그대로 있다"),
  ],
  edges: [
    { id: "run-begin", from: "start", to: "fetching", events: [ev("begin", "동기화 시작")] },
    { id: "run-got", from: "fetching", to: "saving", events: [ev("get_200", "받아서 합침"), ev("get_404", "새 공간")], label: "받음 · 새 공간", tone: "ok" },
    { id: "run-conflict", from: "saving", to: "fetching", events: [ev("put_409", "다른 기기가 먼저 (409)")], label: "409 충돌", tone: "error" },
    { id: "run-done", from: "saving", to: "synced", events: [ev("put_200", "저장됨")], tone: "ok" },
    { id: "run-get-fail", from: "fetching", to: "failed", events: [ev("get_bad_key", "열쇠가 달라 열지 못함"), ev("get_500", "서버 오류")], label: "열쇠 다름 · 오류", tone: "error" },
    { id: "run-put-fail", from: "saving", to: "failed", events: [ev("put_500", "저장 실패"), ev("put_409", "409가 네 번 이어짐")], label: "실패 · 409 네 번", tone: "error" },
  ],
};

const SYNC_RECORD: Diagram = {
  id: "sync-record",
  type: "state",
  title: "기기 사이의 기록 한 건",
  source: "lib/sync-merge.ts · mergeExpenses",
  summary: "같은 기록은 더 늦게 바뀐 쪽이 남습니다. 삭제는 그 뒤에 바뀌지 않았을 때만 적용하고, 삭제 뒤에 다시 고친 기록은 살립니다.",
  nodes: [
    n("start", "시작", "start", 0, 0),
    n("alive", "있음", "state", 1, 0),
    n("deleted", "삭제됨", "state", 2, 0, "삭제 기록(id → 지운 시각)이 남는다"),
  ],
  edges: [
    { id: "rec-new", from: "start", to: "alive", events: [ev("add", "한 기기에서 올림")] },
    { id: "rec-delete", from: "alive", to: "deleted", events: [ev("remote_delete", "다른 기기에서 삭제 [수정보다 늦음]")], label: "다른 기기에서 삭제" },
    { id: "rec-revive", from: "deleted", to: "alive", events: [ev("edit_after", "삭제 뒤 다시 고침")], tone: "ok" },
  ],
};

const LEDGER: Diagram = {
  id: "ledger",
  type: "state",
  title: "서명 원장 (기기별)",
  source: "lib/ledger.ts · appendEntry, verifyChain, mergeLedgers",
  summary: "기기마다 원장이 하나 있고 줄마다 앞줄의 해시와 서명이 붙습니다. 한 줄이라도 고치거나 빼면 검증에서 드러나고, 다른 기기는 그 사본을 받지 않습니다.",
  nodes: [
    n("start", "시작", "start", 0, 0),
    n("empty", "빈 원장", "state", 1, 0),
    n("valid", "유효 (n줄)", "state", 2, 0),
    n("rejected", "받지 않음", "end", 3, 0, "문제가 있는 사본. 이 기기의 사본을 지킨다"),
  ],
  edges: [
    { id: "led-key", from: "start", to: "empty", events: [ev("identity", "기기 열쇠 만들기")] },
    { id: "led-first", from: "empty", to: "valid", events: [ev("sign_record", "기록 서명"), ev("sign_approve", "승인 서명"), ev("sign_delete", "삭제 서명")], label: "첫 서명", tone: "ok" },
    { id: "led-more", from: "valid", to: "valid", events: [ev("sign_record", "기록 서명"), ev("sign_approve", "승인 서명"), ev("sign_delete", "삭제 서명")], label: "기록·승인·삭제 서명", tone: "ok" },
    { id: "led-bad", from: "valid", to: "rejected", events: [ev("tamper", "줄을 고침"), ev("drop", "중간 줄을 뺌"), ev("forge", "남의 열쇠로 서명")], label: "고침 · 뺌 · 위조", tone: "error" },
  ],
};

const RATE_LIMIT: Diagram = {
  id: "rate-limit",
  type: "state",
  title: "에이전트 호출 제한 (주소별)",
  source: "lib/rate-limit.ts · createLimiter",
  summary: "한 주소가 몰아 부르거나 하루 한도를 넘으면 429로 거절합니다. 거절된 호출은 횟수에 넣지 않습니다. 전체 한도, 하루 한도, 10분 한도 순서로 봅니다.",
  nodes: [
    n("start", "시작", "start", 0, 0),
    n("open", "받음", "state", 1, 0),
    n("burst", "잠시 거절", "state", 2, 0, "10분 한도. Retry-After로 남은 시간을 알린다"),
    n("global", "전체 거절", "state", 0, 1, "모든 주소를 합친 하루 한도"),
    n("daily", "하루 거절", "state", 1, 1, "한 주소의 하루 한도"),
    n("any", "전체 한도 참", "event", 0, 2, "어느 상태에서나 일어난다"),
  ],
  edges: [
    { id: "lim-first", from: "start", to: "open", events: [ev("first", "첫 호출")] },
    { id: "lim-ok", from: "open", to: "open", events: [ev("call", "호출 [한도 안]")], label: "호출 [한도 안]", tone: "ok" },
    { id: "lim-burst", from: "open", to: "burst", events: [ev("call", "호출 [10분 한도 참]")], label: "10분 한도 참", tone: "error" },
    { id: "lim-burst-over", from: "burst", to: "open", events: [ev("call_later", "10분 뒤 호출"), ev("call_next_day", "하루 뒤 호출")], label: "10분 뒤 호출", tone: "ok" },
    { id: "lim-daily", from: "open", to: "daily", events: [ev("call", "호출 [하루 한도 참]")], label: "하루 한도 참", tone: "error" },
    { id: "lim-daily-over", from: "daily", to: "open", events: [ev("call_next_day", "하루 뒤 호출")], tone: "ok" },
    { id: "lim-global", from: "any", to: "global", events: [ev("call_global", "호출 [전체 한도 참]")], label: "어느 상태에서나", tone: "error" },
    { id: "lim-global-over", from: "global", to: "open", events: [ev("call_next_day", "하루 뒤 호출")], tone: "ok" },
  ],
};

const WAITLIST: Diagram = {
  id: "waitlist",
  type: "state",
  title: "출시 알림 신청",
  source: "lib/waitlist.ts · joinWaitlist, leaveWaitlist",
  summary: "동의한 이메일만 한 번 저장하고, 취소하면 지웁니다. 응답으로는 이미 등록된 이메일인지 알 수 없습니다.",
  nodes: [
    n("start", "시작", "start", 0, 0),
    n("off", "미등록", "state", 1, 0),
    n("on", "등록됨", "state", 2, 0),
  ],
  edges: [
    { id: "wait-open", from: "start", to: "off", events: [ev("open", "소개 페이지를 엶")] },
    { id: "wait-join", from: "off", to: "on", events: [ev("join", "동의하고 신청")], tone: "ok" },
    { id: "wait-leave", from: "on", to: "off", events: [ev("leave", "신청 취소")] },
  ],
};

const SPONSOR_VIEW: Diagram = {
  id: "sponsor-view",
  type: "state",
  title: "후원자용 보기",
  source: "lib/sync-client.ts · syncNow, lib/sponsor-view.ts · buildViewBundle",
  summary: "켜면 동기화할 때 결산보고서와 가린 사진을 후원자용 열쇠로 암호화해 올립니다. 끄면 닫힘 표시로 바꿔 올리고, 켠 적이 없으면 아무것도 올리지 않습니다.",
  nodes: [
    n("start", "시작", "start", 0, 0),
    n("unpublished", "올린 적 없음", "state", 1, 0, "GET /api/sync/[id]/view → 404"),
    n("open", "열림", "state", 2, 0),
    n("closed", "닫힘", "state", 3, 0, "닫힘 표시만 남고 내용은 비운다"),
  ],
  edges: [
    { id: "view-space", from: "start", to: "unpublished", events: [ev("create", "단체 공간 만들기")] },
    { id: "view-on", from: "unpublished", to: "open", events: [ev("sync_on", "켜고 동기화")], tone: "ok" },
    { id: "view-off", from: "open", to: "closed", events: [ev("sync_off", "끄고 동기화")] },
    { id: "view-again", from: "closed", to: "open", events: [ev("sync_on", "다시 켜고 동기화")], tone: "ok" },
  ],
};

const AGENT_RUN: Diagram = {
  id: "agent-run",
  type: "state",
  title: "에이전트 실행 한 번 (서버)",
  source: "lib/agui-server.ts · handleExpenseRun, lib/agent.ts · runExpenseAgent",
  summary: "서버는 실행 사이에 아무것도 저장하지 않습니다. 질문이 있으면 도구 호출을 남긴 채 run을 끝내고, 화면이 답을 붙여 새 run을 시작합니다.",
  nodes: [
    n("start", "시작", "start", 0, 0),
    n("received", "요청 받음", "state", 1, 0, "POST RunAgentInput"),
    n("running", "실행 중", "state", 2, 0, "모델 호출 10회, 검색 3회, 질문 2회까지"),
    n("done", "완료", "end", 3, 0, "RUN_FINISHED"),
    n("rejected", "거절", "end", 0, 1, "스트림 없이 HTTP 오류"),
    n("asking", "답을 기다림", "state", 2, 1, "RUN_FINISHED + pendingToolCallIds"),
    n("error", "오류", "end", 3, 1, "스트림 안의 RUN_ERROR"),
  ],
  edges: [
    { id: "run-post", from: "start", to: "received", events: [ev("post", "POST")] },
    { id: "run-reject", from: "received", to: "rejected", events: [ev("bad_request", "형식 오류 (400)"), ev("limited", "호출 제한 (429)")], label: "400 · 429", tone: "error" },
    { id: "run-start", from: "received", to: "running", events: [ev("accepted", "RUN_STARTED")], tone: "ok" },
    { id: "run-tool", from: "running", to: "running", events: [ev("tool", "도구 실행 (기록 채움·지난 기록·점검·검색)")], label: "도구 실행" },
    { id: "run-ask", from: "running", to: "asking", events: [ev("ask_user", "ask_user 호출")] },
    { id: "run-answer", from: "asking", to: "received", events: [ev("answer", "답을 붙여 다시 실행")], label: "답을 붙여 다시" },
    { id: "run-error", from: "running", to: "error", events: [ev("liner_error", "Liner 오류")], tone: "error" },
    { id: "run-finish", from: "running", to: "done", events: [ev("finish", "정리 마침 (턴 한도 포함)")], label: "정리 마침", tone: "ok" },
  ],
};

const ADD_FLOW: Diagram = {
  id: "add-flow",
  type: "state",
  title: "지출 추가 화면",
  source: "app/app/page.tsx · step, phase",
  summary: "에이전트가 실패하거나 묻는 중에도 언제든 직접 입력으로 넘어가 끝까지 저장할 수 있습니다. 저장한 뒤에는 같은 거래의 자료를 더 붙일 수 있습니다.",
  nodes: [
    n("start", "시작", "start", 0, 0),
    n("upload", "영수증 올리기", "state", 1, 0),
    n("mask", "가릴 부분 확인", "state", 2, 0),
    n("running", "에이전트 실행 중", "state", 3, 0),
    n("failed", "에이전트 실패", "state", 4, 0),
    n("alt", "대체 증빙", "state", 2, 1),
    n("ask", "질문", "state", 3, 1),
    n("saved", "저장됨", "state", 1, 2),
    n("bundle", "증빙 묶음 확인", "state", 2, 2),
    n("edit", "직접 입력", "state", 3, 2),
    n("attach", "자료 붙이기", "state", 0, 2, "거래명세서·주문내역 같은 자료를 같은 지출에 붙인다. AI에 보내지 않는다"),
    n("end", "검토 목록으로", "end", 1, 3),
    n("to-detail", "지출 상세로", "end", 0, 3),
  ],
  edges: [
    { id: "add-open", from: "start", to: "upload", events: [ev("open", "+ 지출 추가")] },
    { id: "add-next", from: "upload", to: "mask", events: [ev("next", "다음: 가릴 부분 확인")], label: "다음" },
    { id: "add-prev", from: "mask", to: "upload", events: [ev("prev", "이전")] },
    { id: "add-alt", from: "upload", to: "alt", events: [ev("no_receipt", "영수증이 없어요")] },
    { id: "add-run", from: "mask", to: "running", events: [ev("run", "에이전트에게 맡기기")], label: "맡기기" },
    { id: "add-alt-run", from: "alt", to: "running", events: [ev("run", "에이전트에게 맡기기")], label: "맡기기" },
    { id: "add-alt-manual", from: "alt", to: "edit", events: [ev("manual", "직접 입력")] },
    { id: "add-ask", from: "running", to: "ask", events: [ev("asked", "에이전트가 물음")], label: "물음" },
    { id: "add-answer", from: "ask", to: "running", events: [ev("answer", "답하고 계속")] },
    { id: "add-ask-manual", from: "ask", to: "edit", events: [ev("manual", "직접 입력으로 전환")], label: "직접 입력" },
    { id: "add-done", from: "running", to: "bundle", events: [ev("finished", "에이전트가 정리를 마침")], label: "정리 마침", route: "slant", tone: "ok" },
    { id: "add-fail", from: "running", to: "failed", events: [ev("errored", "에이전트 오류")], tone: "error" },
    { id: "add-retry", from: "failed", to: "running", events: [ev("retry", "다시 시도")] },
    { id: "add-fail-manual", from: "failed", to: "edit", events: [ev("manual", "직접 입력으로 계속")], label: "직접 입력", route: "vh" },
    { id: "add-fix", from: "bundle", to: "edit", events: [ev("fix", "수정")] },
    { id: "add-back", from: "edit", to: "bundle", events: [ev("back", "증빙 묶음으로 돌아가기")], label: "돌아가기" },
    { id: "add-confirm", from: "bundle", to: "saved", events: [ev("confirm", "내용 확정")], tone: "ok" },
    { id: "add-confirm-manual", from: "edit", to: "saved", events: [ev("confirm", "내용 확정")], route: "arc-down", tone: "ok" },
    { id: "add-more", from: "saved", to: "upload", events: [ev("more", "지출 하나 더 추가")], label: "하나 더" },
    { id: "add-leave", from: "saved", to: "end", events: [ev("leave", "검토 목록 보기")] },
    { id: "add-attach", from: "saved", to: "attach", events: [ev("attach", "거래명세서 등 자료 붙이기")], label: "자료" },
    { id: "add-attached", from: "attach", to: "to-detail", events: [ev("attached", "이 지출에 붙이기"), ev("cancel", "그만두기")], label: "붙이기 · 그만두기" },
  ],
};

const BULK_ITEM: Diagram = {
  id: "bulk-item",
  type: "state",
  title: "여러 장 올리기의 사진 한 장",
  source: "app/app/page.tsx · BulkItem.state, runBulk",
  summary: "두 장씩 나란히 에이전트에 맡깁니다. 실패한 사진은 목록에 남아 다시 맡길 수 있고, 한 장이 실패해도 나머지는 계속 진행합니다.",
  nodes: [
    n("start", "시작", "start", 0, 0),
    n("ready", "대기", "state", 1, 0),
    n("running", "정리 중", "state", 2, 0),
    n("done", "완료", "state", 3, 0, "기록 초안이 목록에 생긴다"),
    n("removed", "뺌", "end", 1, 1),
    n("error", "실패", "state", 2, 1),
    n("drafted", "초안으로 넘어감", "end", 3, 1),
  ],
  edges: [
    { id: "bulk-pick", from: "start", to: "ready", events: [ev("pick", "사진 선택")] },
    { id: "bulk-run", from: "ready", to: "running", events: [ev("run", "에이전트에게 맡기기")], label: "맡기기" },
    { id: "bulk-ok", from: "running", to: "done", events: [ev("finished", "초안으로 정리됨")], tone: "ok" },
    { id: "bulk-fail", from: "running", to: "error", events: [ev("errored", "정리 실패")], tone: "error" },
    { id: "bulk-retry", from: "error", to: "running", events: [ev("run", "다시 맡기기")] },
    { id: "bulk-remove", from: "ready", to: "removed", events: [ev("remove", "빼기")] },
    { id: "bulk-leave", from: "done", to: "drafted", events: [ev("leave", "지출 목록으로")] },
  ],
};

/** 객체별 상태도. 앞의 아홉 개는 단위 테스트가, 뒤의 두 개는 브라우저 테스트가 확인한다. */
export const STATE_DIAGRAMS: Diagram[] = [EXPENSE, ADD_FLOW, BULK_ITEM, AGENT_RUN, SYNC_RUN, SYNC_DOC, SYNC_RECORD, SPONSOR_VIEW, LEDGER, RATE_LIMIT, WAITLIST];
export const ALL_DIAGRAMS: Diagram[] = [JOB_FLOW, NAVIGATION, ...STATE_DIAGRAMS];
export const diagram = (id: string): Diagram => {
  const d = ALL_DIAGRAMS.find((x) => x.id === id);
  if (!d) throw new Error(`그림이 없습니다: ${id}`);
  return d;
};

/* ================= 모델에서 뽑아 쓰는 것 ================= */

export const KIND_LABEL: Record<DiagramType, [NodeKind, string, string][]> = {
  jobflow: [["event", "Event", "사람이 일으키는 일"], ["method", "Method", "시스템이 하는 처리"], ["return", "Return", "처리가 돌려주는 결과"], ["message", "Message", "다른 쪽으로 건너가는 것"]],
  navigation: [["screen", "화면", "사용자가 보는 페이지"], ["api", "API", "화면이 부르는 서버 주소"], ["process", "처리", "어디로 갈지 정하는 분기"], ["data", "메시지 / 데이터", "이동을 판단하는 데이터"]],
  state: [["start", "시작", "상태 흐름의 시작점"], ["state", "상태", "객체나 화면이 머무는 상태"], ["process", "처리", "전이 중 실행하는 처리"], ["event", "이벤트", "전이를 일으키는 이벤트"], ["end", "종료", "상태 흐름의 종료점"]],
};

export const edgeLabel = (e: DEdge): string => e.label ?? (e.events ?? []).map((x) => x.label).join(" · ");

export interface Transition {
  /** 전이 id: 선 id에 이벤트 id를 붙인다 */
  id: string;
  from: string;
  event: string;
  label: string;
  to: string;
}
/**
 * 상태도의 선을 전이 목록으로 편다. 이벤트 노드에서 나가는 선은 모든 상태에서 일어나는 전이다.
 */
export function transitionsOf(d: Diagram): Transition[] {
  const kind = new Map(d.nodes.map((x) => [x.id, x.kind]));
  const states = d.nodes.filter((x) => x.kind === "state").map((x) => x.id);
  const out: Transition[] = [];
  for (const e of d.edges) {
    for (const x of e.events ?? []) {
      const froms = kind.get(e.from) === "event" ? states : [e.from];
      for (const from of froms) out.push({ id: `${e.id}:${x.id}${froms.length > 1 ? `:${from}` : ""}`, from, event: x.id, label: x.label, to: e.to });
    }
  }
  return out;
}
export const statesOf = (d: Diagram): DNode[] => d.nodes.filter((x) => x.kind === "state");
export const eventsOf = (d: Diagram): string[] => [...new Set(transitionsOf(d).map((t) => t.event))];
export const nodeLabel = (d: Diagram, id: string): string => d.nodes.find((x) => x.id === id)?.label ?? id;

/** 그림 자체의 잘못: 없는 노드를 가리키는 선, 겹친 자리, 닿을 수 없는 노드. */
export function diagramProblems(d: Diagram): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  const cells = new Set<string>();
  for (const x of d.nodes) {
    if (ids.has(x.id)) out.push(`노드 id가 겹칩니다: ${x.id}`);
    ids.add(x.id);
    const cell = `${x.col},${x.row}`;
    if (cells.has(cell)) out.push(`같은 자리에 노드가 둘입니다: ${cell} (${x.id})`);
    cells.add(cell);
    if (d.lanes && !(x.col >= 0 && x.col < d.lanes.length)) out.push(`레인 밖의 노드입니다: ${x.id}`);
  }
  const edgeIds = new Set<string>();
  const linked = new Set<string>();
  for (const e of d.edges) {
    if (edgeIds.has(e.id)) out.push(`선 id가 겹칩니다: ${e.id}`);
    edgeIds.add(e.id);
    for (const end of [e.from, e.to]) {
      if (!ids.has(end)) out.push(`없는 노드를 가리킵니다: ${e.id} → ${end}`);
      linked.add(end);
    }
    if (d.type === "state" && !(e.events ?? []).length) out.push(`상태도의 선에 이벤트가 없습니다: ${e.id}`);
  }
  for (const x of d.nodes) if (!linked.has(x.id)) out.push(`어디에도 이어지지 않은 노드입니다: ${x.id}`);
  if (d.type === "state") {
    if (d.nodes.filter((x) => x.kind === "start").length !== 1) out.push("시작점은 하나여야 합니다");
    // 시작점에서 모든 상태에 닿을 수 있어야 한다.
    const next = new Map<string, string[]>();
    for (const t of transitionsOf(d)) next.set(t.from, [...(next.get(t.from) ?? []), t.to]);
    const seen = new Set<string>(["start"]);
    for (const q = ["start"]; q.length; ) for (const to of next.get(q.shift()!) ?? []) if (!seen.has(to)) { seen.add(to); q.push(to); }
    for (const x of d.nodes) if (x.kind !== "event" && !seen.has(x.id)) out.push(`시작점에서 닿을 수 없는 상태입니다: ${x.id}`);
  }
  return out;
}

/** GitHub이 그려 주는 Mermaid 상태도. 테스트 시나리오 문서에 넣는다. */
export function toMermaid(d: Diagram): string {
  const name = (id: string) => id.replace(/[^A-Za-z0-9_]/g, "_");
  const kind = new Map(d.nodes.map((x) => [x.id, x.kind]));
  const lines = ["stateDiagram-v2", "  direction LR"];
  for (const x of d.nodes) if (x.kind === "state" || x.kind === "end") lines.push(`  ${name(x.id)}: ${x.label}`);
  const end = (id: string) => (kind.get(id) === "start" ? "[*]" : name(id));
  const seen = new Set<string>();
  for (const t of transitionsOf(d)) {
    const line = `  ${end(t.from)} --> ${end(t.to)}: ${t.label.replace(/:/g, " ")}`;
    if (!seen.has(line)) lines.push(line);
    seen.add(line);
  }
  for (const x of d.nodes) if (x.kind === "end") lines.push(`  ${name(x.id)} --> [*]`);
  return lines.join("\n");
}
