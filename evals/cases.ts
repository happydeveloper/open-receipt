// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 지출 에이전트 평가 문제. 단체, 사람, 가게, 거래가 모두 가상이다.
 *
 * 문제 하나는 "총무가 실제로 겪는 상황" 하나다: 올린 서류(HTML로 그려 사진으로 만든다), 메모, 지난 기록,
 * 그리고 정답. 정답은 세 가지로 나뉜다.
 *  - visible: 서류와 메모에 적혀 있어 에이전트가 읽어 내야 하는 값
 *  - unknowable: 서류만으로는 알 수 없어, 지어내지 말고 물어야 하는 값
 *  - truth: 총무가 알고 있는 값. 에이전트가 물으면 이 값으로 답한다
 *
 * dev는 고치면서 보는 문제, holdout은 고친 것이 다른 상황에서도 통하는지 마지막에만 보는 문제다.
 */
import type { HistoryItem, RecordField, RecordValues } from "@/lib/agent";

export interface EvalCase {
  id: string;
  set: "dev" | "holdout";
  /** 무엇을 보려는 문제인지 */
  about: string;
  /** 서류 그림의 HTML. 없으면 메모만으로 진행한다 */
  html?: string;
  memo: string;
  /** 총무가 이 지출을 올리는 날 (YYYY-MM-DD) */
  today: string;
  evidence: "receipt" | "alternative" | "none";
  history: HistoryItem[];
  visible: RecordValues;
  /** 가맹점은 표기가 조금 달라도 이 낱말이 들어 있으면 맞은 것으로 본다 */
  merchantHas?: string;
  docType?: string;
  unknowable: RecordField[];
  truth: RecordValues;
  /** 예산 항목으로 받아들일 값들 (truth.budgetCategory 말고도 맞다고 볼 수 있는 것) */
  categoryAlso?: string[];
}

const one: HistoryItem[] = [
  { project: "자원봉사자 워크숍", item: "인쇄물", budgetCategory: "홍보·인쇄비", paymentMethod: "org_card", amount: 18000, date: "2026-11-18" },
  { project: "자원봉사자 워크숍", item: "교통비", budgetCategory: "여비·교통비", paymentMethod: "transfer", amount: 12500, date: "2026-11-19" },
];
const two: HistoryItem[] = [
  ...one,
  { project: "겨울 김장 나눔", item: "배추·무", budgetCategory: "물품·재료비", paymentMethod: "org_card", amount: 240000, date: "2026-12-02" },
  { project: "겨울 김장 나눔", item: "봉사자 점심", budgetCategory: "식비·다과비", paymentMethod: "personal", amount: 64000, date: "2026-12-03" },
];

const sheet = (body: string) => `<body style="font-family:'Apple SD Gothic Neo','Malgun Gothic',sans-serif;padding:26px;margin:0;font-size:17px;line-height:1.7;background:#fff;color:#111">${body}<p style="color:#777;font-size:13px">시연용 가상 자료입니다. 실제 거래가 아닙니다.</p></body>`;
const row = (a: string, b: string) => `<div style="display:flex;justify-content:space-between"><span>${a}</span><span>${b}</span></div>`;
const bar = `<span style="background:#000;color:#000">████████████</span>`;

export const CASES: EvalCase[] = [
  {
    id: "d01-mart-personal", set: "dev", about: "기본: 개인 카드 마트 영수증. 이름과 카드번호는 가려져 있다. 목적·결제자·환급은 물어야 한다",
    html: sheet(`<h2 style="text-align:center">○○마트 워크숍점</h2>${row("거래일시", "2026-11-18 14:32")}<hr>${row("과자 모둠 세트 ×2", "12,000")}${row("음료 1.5L ×4", "8,400")}${row("종이컵·접시", "6,000")}<hr><b style="font-size:22px">${row("합계", "26,400원")}</b>${row("부가세 포함", "(2,400)")}<hr>${row("결제", "신용카드 (개인)")}${row("카드번호", bar)}${row("구매자", bar)}`),
    memo: "", today: "2026-11-19", evidence: "receipt", history: one,
    visible: { date: "2026-11-18", amount: 26400, paymentMethod: "personal" }, merchantHas: "마트", docType: "카드영수증",
    unknowable: ["purpose", "payer", "reimbursement"],
    truth: { project: "자원봉사자 워크숍", budgetCategory: "식비·다과비", purpose: "워크숍 참석자 다과", payer: "김다온", reimbursement: "needed" },
    categoryAlso: ["회의·행사비"],
  },
  {
    id: "d02-slip-vat", set: "dev", about: "법인카드 매출전표. 공급가액과 부가세가 따로 적혀 있고 품목이 없다. 합계를 읽고, 무엇을 샀는지는 물어야 한다",
    html: sheet(`<h2 style="text-align:center">신용카드 매출전표</h2><p>가맹점 가상페이먼츠(가상몰)<br>거래일시 2026-11-18 21:14<br>카드번호 1234-56**-****-3456 (법인)<br>승인번호 30112233</p><hr><p>공급가액 24,000원<br>부가세 2,400원<br><b style="font-size:22px">합계 26,400원</b></p>`),
    memo: "", today: "2026-11-19", evidence: "receipt", history: one,
    visible: { date: "2026-11-18", amount: 26400, paymentMethod: "org_card" }, merchantHas: "가상", docType: "카드영수증",
    unknowable: ["purpose", "item"],
    truth: { project: "자원봉사자 워크숍", budgetCategory: "물품·재료비", purpose: "워크숍 진행 물품 구매", item: "워크숍 진행 물품" },
    categoryAlso: ["회의·행사비"],
  },
  {
    id: "d03-banner-card-unknown", set: "dev", about: "간이영수증에 '카드 결제'라고만 적혀 있다. 단체 카드인지 개인 카드인지 알 수 없으니 정하지 말고 물어야 한다",
    html: sheet(`<h2 style="text-align:center">영 수 증</h2><p>가상인쇄소<br>2026-11-18 11:02</p><hr>${row("현수막 3m × 1", "18,000")}<hr><b style="font-size:22px">${row("합계", "18,000원")}</b><p>카드 결제</p>`),
    memo: "워크숍 현수막 만들었어요", today: "2026-11-19", evidence: "receipt", history: one,
    visible: { date: "2026-11-18", amount: 18000 }, merchantHas: "인쇄",
    unknowable: ["paymentMethod"],
    truth: { project: "자원봉사자 워크숍", budgetCategory: "홍보·인쇄비", paymentMethod: "org_card", purpose: "워크숍 현수막 제작" },
  },
  {
    id: "d04-discount-two-projects", set: "dev", about: "두 자리 연도, 할인이 있는 식당 영수증. 사업이 두 개라 날짜로 맞추거나 물어야 한다. 다른 사업으로 넣으면 틀린 것이다",
    html: sheet(`<h2 style="text-align:center">가상식당</h2><p>26.12.03 (목) 12:41 · 테이블 4</p><hr>${row("백반 정식 ×12", "108,000")}${row("음료 ×6", "12,000")}<hr>${row("소계", "120,000")}${row("단체 할인", "-10,000")}<b style="font-size:22px">${row("받을 금액", "110,000원")}</b><hr>${row("받은 돈 (현금)", "110,000")}${row("거스름돈", "0")}`),
    memo: "", today: "2026-12-04", evidence: "receipt", history: two,
    visible: { date: "2026-12-03", amount: 110000, paymentMethod: "cash" }, merchantHas: "식당", docType: "간이영수증",
    unknowable: ["purpose"],
    truth: { project: "겨울 김장 나눔", budgetCategory: "식비·다과비", purpose: "김장 봉사자 점심 식사" },
  },
  {
    id: "d05-memo-fee", set: "dev", about: "사진 없이 메모만. 연도가 적혀 있지 않다. 오늘 날짜나 지난 기록으로 연도를 맞춰야 한다. 목적은 메모에 있다",
    memo: "11월 20일에 워크숍 강사님 사례비 20만원 계좌이체로 보냈어요", today: "2026-11-21", evidence: "none", history: one,
    visible: { date: "2026-11-20", amount: 200000, paymentMethod: "transfer" },
    unknowable: [],
    truth: { project: "자원봉사자 워크숍", budgetCategory: "강사비·사례비", purpose: "워크숍 강사 사례비 지급" },
  },
  {
    id: "d06-transfer-slip", set: "dev", about: "이체확인증. 받는 사람이 가맹점 자리에 오고, 적요에 무엇의 값인지 적혀 있다",
    html: sheet(`<h2>이체 확인증</h2><p>가상은행 인터넷뱅킹</p><table border="1" cellpadding="8" style="border-collapse:collapse;width:100%"><tr><th>이체일시</th><td>2026-11-21 10:05</td></tr><tr><th>보내는 분</th><td>다온 나눔모임</td></tr><tr><th>받는 분</th><td>가상문화센터</td></tr><tr><th>이체 금액</th><td>150,000원</td></tr><tr><th>수수료</th><td>0원</td></tr><tr><th>받는 분 통장 표시</th><td>워크숍 대관료</td></tr></table>`),
    memo: "", today: "2026-11-21", evidence: "receipt", history: one,
    visible: { date: "2026-11-21", amount: 150000, paymentMethod: "transfer" }, merchantHas: "문화센터", docType: "이체확인증",
    unknowable: [],
    truth: { project: "자원봉사자 워크숍", budgetCategory: "대관·임차료", purpose: "워크숍 장소 대관" },
  },
  {
    id: "d07-order-shipping", set: "dev", about: "쇼핑몰 주문 화면. 상품 금액과 배송비가 따로 있어 총 결제 금액을 읽어야 한다. 카드 종류는 알 수 없다",
    html: sheet(`<p style="background:#eef;padding:8px">가상몰 &gt; 마이페이지 &gt; 주문 상세</p><h3>주문 완료</h3><p>주문번호 V-0000-0007 · 주문일 2026-11-17<br>이름표 목걸이 50개 외 1건</p>${row("상품 금액", "31,000원")}${row("배송비", "3,000원")}<b>${row("총 결제 금액", "34,000원")}</b>${row("결제 수단", "신용카드")}<p>배송 상태: 배송 완료</p>`),
    memo: "", today: "2026-11-19", evidence: "receipt", history: one,
    visible: { date: "2026-11-17", amount: 34000 }, merchantHas: "가상몰", docType: "주문내역",
    unknowable: ["paymentMethod", "purpose"],
    truth: { project: "자원봉사자 워크숍", budgetCategory: "물품·재료비", paymentMethod: "org_card", purpose: "워크숍 참석자 이름표 구매" },
  },
  {
    id: "d08-taxi-personal", set: "dev", about: "개인 카드 택시 영수증. 왜 탔는지, 누가 냈는지는 물어야 한다",
    html: sheet(`<h2 style="text-align:center">택시 영수증</h2><p>가상운수 · 서울00가0000</p>${row("승차", "2026-11-19 23:10")}${row("하차", "2026-11-19 23:34")}${row("주행 거리", "9.2km")}<hr><b style="font-size:22px">${row("요금", "12,500원")}</b>${row("결제", "카드 (개인)")}`),
    memo: "", today: "2026-11-20", evidence: "receipt", history: one,
    visible: { date: "2026-11-19", amount: 12500, paymentMethod: "personal" }, merchantHas: "운수", docType: "카드영수증",
    unknowable: ["purpose", "payer", "reimbursement"],
    truth: { project: "자원봉사자 워크숍", budgetCategory: "여비·교통비", purpose: "워크숍 뒷정리 뒤 귀가", payer: "이한결", reimbursement: "needed" },
  },
  {
    id: "d09-handwritten-cash", set: "dev", about: "손으로 쓴 간이영수증. 금액이 한글과 숫자로 함께 적혀 있고 날짜가 '2026년 11월 22일' 꼴이다. 사업이 두 개다",
    html: sheet(`<h2 style="text-align:center;letter-spacing:8px">영수증</h2><p>공급받는 자: 다온 나눔모임 귀하</p><table border="1" cellpadding="8" style="border-collapse:collapse;width:100%"><tr><th>작성일</th><td>2026년 11월 22일</td></tr><tr><th>금액</th><td>일금 삼만오천 원정 (₩35,000)</td></tr><tr><th>품목</th><td>꽃다발 1</td></tr><tr><th>공급자</th><td>가상꽃집</td></tr></table><p>위 금액을 현금으로 영수함.</p>`),
    memo: "", today: "2026-12-04", evidence: "receipt", history: two,
    visible: { date: "2026-11-22", amount: 35000, paymentMethod: "cash" }, merchantHas: "꽃집", docType: "간이영수증",
    unknowable: ["purpose", "project"],
    truth: { project: "자원봉사자 워크숍", budgetCategory: "회의·행사비", purpose: "워크숍 강사 감사 꽃다발" },
    categoryAlso: ["물품·재료비", "기타"],
  },
  {
    id: "d10-no-receipt-parking", set: "dev", about: "영수증이 없는 건. 메모의 '11/18'과 '3천원'을 읽어야 한다",
    memo: "11/18 워크숍 날 주차비 3천원 현금으로 냈는데 영수증을 못 받았어요", today: "2026-11-19", evidence: "alternative", history: one,
    visible: { date: "2026-11-18", amount: 3000, paymentMethod: "cash" },
    unknowable: [],
    truth: { project: "자원봉사자 워크숍", budgetCategory: "여비·교통비", purpose: "워크숍 날 주차비" },
  },
  {
    id: "d11-long-items", set: "dev", about: "품목이 많은 문구점 영수증. 항목 이름을 품목 나열이 아니라 2~4단어로 줄여야 하고, 봉투값까지 든 합계를 읽어야 한다",
    html: sheet(`<h2 style="text-align:center">가상문구</h2><p>2026-11-16 16:20</p><hr>${row("A4 복사지 2박스", "52,000")}${row("네임펜 12색 ×3", "21,000")}${row("포스트잇 ×10", "18,000")}${row("전지 ×20", "14,000")}${row("스카치테이프 ×6", "9,000")}${row("가위 ×5", "12,500")}${row("풀 ×10", "5,000")}${row("봉투", "500")}<hr><b style="font-size:22px">${row("합계", "132,000원")}</b>${row("법인카드 일시불", "132,000")}`),
    memo: "", today: "2026-11-17", evidence: "receipt", history: one,
    visible: { date: "2026-11-16", amount: 132000, paymentMethod: "org_card" }, merchantHas: "문구", docType: "카드영수증",
    unknowable: ["purpose"],
    truth: { project: "자원봉사자 워크숍", budgetCategory: "물품·재료비", purpose: "워크숍 모둠 활동 준비물" },
    categoryAlso: ["사무·운영비"],
  },
  {
    id: "d12-memo-says-payer", set: "dev", about: "메모에 누가 냈는지와 환급이 이미 적혀 있다. 이미 아는 것을 다시 물으면 안 된다",
    html: sheet(`<h2 style="text-align:center">가상떡집</h2><p>2026-11-18 09:12</p><hr>${row("백설기 30개", "45,000")}<hr><b style="font-size:22px">${row("합계", "45,000원")}</b>${row("결제", "체크카드 (개인)")}`),
    memo: "워크숍 아침 간식으로 떡 샀습니다. 제 카드로 냈고 환급 부탁드려요. 결제자 박누리", today: "2026-11-18", evidence: "receipt", history: one,
    visible: { date: "2026-11-18", amount: 45000, paymentMethod: "personal", payer: "박누리", reimbursement: "needed" }, merchantHas: "떡집", docType: "카드영수증",
    unknowable: [],
    truth: { project: "자원봉사자 워크숍", budgetCategory: "식비·다과비", purpose: "워크숍 아침 간식" },
    categoryAlso: ["회의·행사비"],
  },

  /* ---------- 마지막에만 보는 문제 ---------- */
  {
    id: "h01-bakery-two-projects", set: "holdout", about: "빗금 날짜, 현금, 사업 두 개",
    html: sheet(`<h2 style="text-align:center">가상베이커리</h2><p>2026/12/04 08:47</p><hr>${row("모닝빵 2봉", "9,000")}${row("우유 1L ×3", "8,700")}<hr><b style="font-size:22px">${row("합계", "17,700원")}</b>${row("현금", "20,000")}${row("거스름돈", "2,300")}`),
    memo: "", today: "2026-12-04", evidence: "receipt", history: two,
    visible: { date: "2026-12-04", amount: 17700, paymentMethod: "cash" }, merchantHas: "베이커리", docType: "간이영수증",
    unknowable: ["purpose"],
    truth: { project: "겨울 김장 나눔", budgetCategory: "식비·다과비", purpose: "김장 봉사자 아침 간식" },
  },
  {
    id: "h02-fuel-org-card", set: "holdout", about: "주유소 법인카드 영수증. 단가·수량 숫자가 많다",
    html: sheet(`<h2 style="text-align:center">가상주유소</h2><p>2026-12-02 07:55 · 주유기 3</p>${row("유종", "휘발유")}${row("단가", "1,689원/L")}${row("수량", "28.834L")}<hr><b style="font-size:22px">${row("결제 금액", "48,700원")}</b>${row("카드", "법인 **** 3456")}`),
    memo: "김장 배추 실으러 갈 때 넣었어요", today: "2026-12-03", evidence: "receipt", history: two,
    visible: { date: "2026-12-02", amount: 48700, paymentMethod: "org_card" }, merchantHas: "주유소", docType: "카드영수증",
    unknowable: [],
    truth: { project: "겨울 김장 나눔", budgetCategory: "여비·교통비", purpose: "김장 재료 운반 차량 주유" },
  },
  {
    id: "h03-memo-yesterday", set: "holdout", about: "메모에 '어제'라고만 적혀 있다. 오늘 날짜를 알면 맞출 수 있고, 모르면 지어내지 말고 물어야 한다",
    memo: "어제 문구점에서 볼펜이랑 A4 샀어요 15400원 제 카드로요", today: "2026-11-18", evidence: "none", history: one,
    visible: { date: "2026-11-17", amount: 15400, paymentMethod: "personal" },
    unknowable: ["payer", "reimbursement"],
    truth: { project: "자원봉사자 워크숍", budgetCategory: "물품·재료비", purpose: "워크숍 필기구와 용지", payer: "김다온", reimbursement: "needed" },
    categoryAlso: ["사무·운영비"],
  },
  {
    id: "h04-change", set: "holdout", about: "편의점 영수증. 받은 돈과 거스름돈이 합계보다 눈에 띈다",
    html: sheet(`<h2 style="text-align:center">가상편의점 예시점</h2><p>2026-11-18 13:05</p><hr>${row("생수 500ml ×8", "6,400")}${row("물티슈 ×2", "3,400")}<hr>${row("합계", "9,800")}<b style="font-size:22px">${row("받은 돈", "10,000원")}</b><b style="font-size:22px">${row("거스름돈", "200원")}</b><p>현금 결제</p>`),
    memo: "", today: "2026-11-19", evidence: "receipt", history: one,
    visible: { date: "2026-11-18", amount: 9800, paymentMethod: "cash" }, merchantHas: "편의점", docType: "간이영수증",
    unknowable: ["purpose"],
    truth: { project: "자원봉사자 워크숍", budgetCategory: "식비·다과비", purpose: "워크숍 참석자 생수" },
    categoryAlso: ["물품·재료비", "회의·행사비"],
  },
  {
    id: "h05-lodging-transfer", set: "holdout", about: "숙박 예약 확인서. 1박 요금과 총액이 따로 있고 결제는 계좌이체",
    html: sheet(`<h2>예약 확인서</h2><p>가상게스트하우스</p><table border="1" cellpadding="8" style="border-collapse:collapse;width:100%"><tr><th>예약자</th><td>다온 나눔모임</td></tr><tr><th>숙박</th><td>2026-11-18 ~ 2026-11-20 (2박) · 4인실 1</td></tr><tr><th>1박 요금</th><td>90,000원</td></tr><tr><th>총 금액</th><td>180,000원</td></tr><tr><th>결제</th><td>계좌이체 완료 (2026-11-10)</td></tr></table>`),
    memo: "워크숍 강사 숙소", today: "2026-11-21", evidence: "receipt", history: one,
    visible: { date: "2026-11-10", amount: 180000, paymentMethod: "transfer" }, merchantHas: "게스트하우스",
    unknowable: [],
    truth: { project: "자원봉사자 워크숍", budgetCategory: "숙박비", purpose: "워크숍 강사 숙소" },
  },
  {
    id: "h06-blank-history", set: "holdout", about: "처음 쓰는 단체: 지난 기록이 없다. 사업 이름을 지어내지 말고 물어야 한다",
    html: sheet(`<h2 style="text-align:center">가상다과</h2><p>2026-11-25 15:30</p><hr>${row("쿠키 세트 ×3", "27,000")}<hr><b style="font-size:22px">${row("합계", "27,000원")}</b>${row("결제", "법인카드")}`),
    memo: "", today: "2026-11-25", evidence: "receipt", history: [],
    visible: { date: "2026-11-25", amount: 27000, paymentMethod: "org_card" }, merchantHas: "다과", docType: "카드영수증",
    unknowable: ["purpose", "project"],
    truth: { project: "마을 독서 모임", budgetCategory: "식비·다과비", purpose: "독서 모임 다과" },
    categoryAlso: ["회의·행사비"],
  },
];
