// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 시연에 쓸 가상 영수증과 증빙 서류를 그림으로 만든다.
 *   node scripts/demo-receipts.mjs            # docs/demo/receipts/ 에 저장
 * 단체, 가게, 사람, 카드번호, 계좌번호는 모두 지어낸 것이다. 서류마다 "시연용 가상 자료"라고 적는다.
 * 한 행사(자원봉사자 워크숍, 2026-11-18~19)의 지출로 맞췄다. 02~04는 같은 거래의 서류 세 장이다.
 */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const OUT = process.argv[2] || "docs/demo/receipts";
mkdirSync(OUT, { recursive: true });

const won = (n) => n.toLocaleString("ko-KR");
const NOTE = `<p class="note">시연용 가상 자료입니다. 실제 거래가 아닙니다.</p>`;
const CSS = `
  *{box-sizing:border-box} body{margin:0;background:#e9e6e1;font-family:'Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:#1a1a1a}
  .desk{display:inline-block;padding:28px}
  .paper{background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.18);padding:22px 20px}
  .thermal{width:340px;font-family:'Menlo','D2Coding','Apple SD Gothic Neo',monospace;font-size:13.5px;line-height:1.65;background:#fdfdfb}
  .thermal h1{font-size:19px;text-align:center;margin:0 0 4px;letter-spacing:1px}
  .thermal .c{text-align:center} .thermal hr{border:0;border-top:1px dashed #555;margin:8px 0}
  .row{display:flex;justify-content:space-between;gap:10px} .row span:last-child{text-align:right;white-space:nowrap}
  .big{font-size:18px;font-weight:700} .small{font-size:11.5px;color:#444} .note{font-size:11px;color:#777;text-align:center;margin:10px 0 0}
  .a4{width:560px;font-size:14px;line-height:1.6} .a4 h1{font-size:24px;text-align:center;margin:0 0 14px;letter-spacing:6px}
  table{border-collapse:collapse;width:100%} th,td{border:1px solid #333;padding:6px 8px;font-size:13px} th{background:#f1f1f1} td.r{text-align:right}
  .stamp{display:inline-block;border:2px solid #c0392b;color:#c0392b;border-radius:50%;width:54px;height:54px;line-height:50px;text-align:center;font-size:12px;font-weight:700;transform:rotate(-12deg)}
  .phone{width:360px;padding:0;font-size:14px;border-radius:18px;overflow:hidden} .phone .bar{background:#1f4fd8;color:#fff;padding:12px 16px;font-weight:700}
  .phone .body{padding:16px} .phone .box{border:1px solid #ddd;border-radius:10px;padding:12px;margin:10px 0}
  .hand{font-family:'Nanum Pen Script','Apple SD Gothic Neo',cursive;font-size:24px;color:#1b2a6b}
`;
const rows = (items) => items.map(([n, q, p]) => `<div class="row"><span>${n}${q > 1 ? ` ×${q}` : ""}</span><span>${won(p)}</span></div>`).join("");
const vat = (t) => { const tax = Math.round(t / 11); return [t - tax, tax]; };

/** 감열지 영수증 */
function thermal({ shop, branch, biz, addr, tel, when, no, items, pay, extra = "", tilt = 0 }) {
  const total = items.reduce((s, i) => s + i[2], 0), [net, tax] = vat(total);
  return `<div class="desk"><div class="paper thermal" style="transform:rotate(${tilt}deg)">
    <h1>${shop}</h1><div class="c small">${branch}<br>사업자번호 ${biz} · 대표 홍가상<br>${addr} · ${tel}</div><hr>
    <div class="row"><span>거래일시</span><span>${when}</span></div><div class="row"><span>영수증번호</span><span>${no}</span></div><hr>
    ${rows(items)}<hr>
    <div class="row"><span>과세물품가액</span><span>${won(net)}</span></div><div class="row"><span>부가세</span><span>${won(tax)}</span></div>
    <div class="row big"><span>합계</span><span>${won(total)}원</span></div><hr>${pay}${extra}${NOTE}</div></div>`;
}
const card = (kind, number, name, approval) =>
  `<div class="row"><span>결제</span><span>신용카드 (${kind})</span></div><div class="row"><span>카드번호</span><span>${number}</span></div>` +
  (name ? `<div class="row"><span>구매자</span><span>${name}</span></div>` : "") + `<div class="row"><span>승인번호</span><span>${approval}</span></div>`;

const DOCS = [
  // 1. 개인 카드로 먼저 낸 다과. 이름과 카드번호 전체가 보여 가리기를 보여 주기 좋다.
  ["01-마트-다과-개인카드", thermal({
    shop: "가상마트", branch: "워크숍점", biz: "000-00-00000", addr: "서울시 가상구 예시로 1", tel: "02-000-0000",
    when: "2026-11-18 14:32", no: "20261118-0042",
    items: [["과자 모둠 세트", 2, 12000], ["음료 1.5L", 4, 8400], ["종이컵·접시", 1, 6000], ["귤 1박스", 1, 5400]],
    pay: card("개인", "1234-5678-9012-3456", "김가상", "00112233"),
  })],
  // 2~4. 같은 거래(가상몰 26,400원)의 서류 세 장. 표기와 날짜가 조금씩 다르다.
  ["02-카드전표-가상몰", `<div class="desk"><div class="paper thermal">
    <h1>신용카드 매출전표</h1><hr>
    <div class="row"><span>가맹점</span><span>가상페이먼츠(가상몰)</span></div><div class="row"><span>사업자번호</span><span>000-00-00001</span></div>
    <div class="row"><span>거래일시</span><span>2026-11-18 21:14</span></div><div class="row"><span>카드번호</span><span>9410-12**-****-7788 (법인)</span></div>
    <div class="row"><span>할부</span><span>일시불</span></div><div class="row"><span>승인번호</span><span>30112233</span></div><hr>
    <div class="row"><span>공급가액</span><span>24,000</span></div><div class="row"><span>부가세</span><span>2,400</span></div>
    <div class="row big"><span>합계</span><span>26,400원</span></div>${NOTE}</div></div>`],
  ["03-거래명세서-가상몰", `<div class="desk"><div class="paper a4"><h1>거래명세서</h1>
    <p>공급자 (주)가상몰 · 사업자번호 000-00-00001 · 대표 박가상<br>공급받는 자 다온 나눔모임 · 받는 분 김가상 · 서울시 가상구 예시로 12, 3층<br>발행일 2026-11-19 · 주문번호 V-0000-0001</p>
    <table><tr><th>품목</th><th>수량</th><th>단가</th><th>금액</th></tr>
    <tr><td>과자 모둠 세트</td><td class="r">2</td><td class="r">6,000</td><td class="r">12,000</td></tr>
    <tr><td>음료 1.5L</td><td class="r">4</td><td class="r">2,100</td><td class="r">8,400</td></tr>
    <tr><td>종이컵·접시</td><td class="r">1</td><td class="r">6,000</td><td class="r">6,000</td></tr>
    <tr><th colspan="3">합계 (부가세 포함)</th><td class="r"><b>26,400원</b></td></tr></table>
    <p style="text-align:right;margin:14px 0 0">(주)가상몰 <span class="stamp">가상몰</span></p>${NOTE}</div></div>`],
  ["04-주문화면-가상몰", `<div class="desk"><div class="paper phone"><div class="bar">가상몰 · 주문 상세</div><div class="body">
    <b>주문 완료</b><div class="small">주문번호 V-0000-0001 · 주문일 2026-11-18</div>
    <div class="box">과자 모둠 세트 외 2건<br><span class="small">배송 상태: 배송 준비 중</span></div>
    <div class="box"><div class="row"><span>상품 금액</span><span>26,400원</span></div><div class="row"><span>배송비</span><span>0원</span></div>
    <div class="row big"><span>총 결제 금액</span><span>26,400원</span></div><div class="row small"><span>결제 수단</span><span>신용카드</span></div></div>
    <div class="box small">받는 분 김가상 · 010-0000-0000<br>서울시 가상구 예시로 12, 3층</div>${NOTE}</div></div></div>`],
  // 5. 손으로 쓴 간이영수증. 가게 이름이 도장뿐이라 읽기 어렵다.
  ["05-간이영수증-현수막", `<div class="desk"><div class="paper a4" style="width:420px"><h1 style="letter-spacing:10px">영 수 증</h1>
    <table><tr><th style="width:90px">받는 분</th><td class="hand">다온 나눔모임 귀하</td></tr><tr><th>날짜</th><td class="hand">2026. 11. 18.</td></tr>
    <tr><th>품목</th><td class="hand">현수막 3m 1장</td></tr><tr><th>금액</th><td class="hand">일금 일만팔천 원 (₩18,000)</td></tr>
    <tr><th>비고</th><td class="hand">카드 결제</td></tr></table>
    <p style="text-align:right;margin:14px 0 0">위 금액을 영수함 &nbsp; <span class="stamp">가상인쇄</span></p>${NOTE}</div></div>`],
  // 6. 택시 영수증 (교통비, 개인 카드)
  ["06-택시-교통비", thermal({
    shop: "택시 영수증", branch: "가상운수 · 서울00바0000", biz: "000-00-00002", addr: "서울시 가상구", tel: "02-000-0001",
    when: "2026-11-19 08:47", no: "T-19-0831",
    items: [["운임 (가상역 → 워크숍장)", 1, 12500]],
    pay: card("개인", "5678-12**-****-9012", "", "44556677"),
    extra: `<div class="row small"><span>승차 08:21 / 하차 08:47</span><span>9.2km</span></div>`,
  })],
  // 7. 식당 영수증 (식대, 조직 카드, 3만 원 넘음)
  ["07-식당-점심식대", thermal({
    shop: "가상식당", branch: "본점", biz: "000-00-00003", addr: "서울시 가상구 예시로 7", tel: "02-000-0002",
    when: "2026-11-19 12:38", no: "20261119-0117",
    items: [["비빔밥", 5, 50000], ["된장찌개", 3, 27000], ["공기밥", 2, 2000], ["음료", 5, 10000]],
    pay: card("법인", "9410-12**-****-7788", "", "55667788"),
    extra: `<div class="row small"><span>테이블 6 · 8명</span><span></span></div>`,
  })],
  // 8. 계좌이체 확인증 (대관료). 받는 분 계좌번호가 보인다.
  ["08-이체확인증-대관료", `<div class="desk"><div class="paper a4" style="width:440px"><h1 style="letter-spacing:2px;font-size:21px">이체 확인증</h1>
    <table><tr><th style="width:120px">거래일시</th><td>2026-11-17 16:05:12</td></tr><tr><th>보내는 분</th><td>다온 나눔모임 (가상은행 000-00-000000)</td></tr>
    <tr><th>받는 분</th><td>가상문화센터 (예시은행 111-22-333333)</td></tr><tr><th>이체 금액</th><td><b>100,000원</b></td></tr>
    <tr><th>수수료</th><td>0원</td></tr><tr><th>받는 분 통장 표시</th><td>워크숍 대관료</td></tr><tr><th>거래번호</th><td>GB-20261117-000123</td></tr></table>
    <p class="small" style="margin:10px 0 0">이 확인증은 이체 사실을 확인하는 용도이며 세금계산서가 아닙니다.</p>${NOTE}</div></div>`],
  // 9. 기울어지게 찍힌 편의점 영수증 (소액, 현금)
  ["09-편의점-소액-현금", thermal({
    shop: "가상편의점", branch: "예시로점", biz: "000-00-00004", addr: "서울시 가상구 예시로 3", tel: "02-000-0003",
    when: "2026-11-19 09:05", no: "20261119-0009", tilt: -2.5,
    items: [["A4 용지 100매", 1, 3200], ["네임펜", 1, 1500]],
    pay: `<div class="row"><span>결제</span><span>현금</span></div><div class="row"><span>받은 돈</span><span>5,000</span></div><div class="row"><span>거스름돈</span><span>300</span></div>`,
  })],
];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 700, height: 900 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
for (const [name, html] of DOCS) {
  await page.setContent(`<style>${CSS}</style>${html}`);
  await page.locator(".desk").screenshot({ path: `${OUT}/${name}.png` });
}
// PDF로 받은 서류도 올릴 수 있다는 것을 보여 주려고 거래명세서는 PDF로도 남긴다.
await page.setContent(`<style>${CSS} body{background:#fff}.desk{padding:24px}.paper{box-shadow:none}</style>${DOCS[2][1]}`);
await page.pdf({ path: `${OUT}/03-거래명세서-가상몰.pdf`, format: "A5", printBackground: true });
await browser.close();
console.log(`${DOCS.length}장과 PDF 1개를 ${OUT}에 만들었습니다.`);
