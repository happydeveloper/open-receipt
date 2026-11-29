# 테스트 시나리오

> 이 문서는 `lib/system-map.ts`의 구조도와 테스트가 등록한 시나리오에서 자동으로 만들어집니다.
> 직접 고치지 말고 `UPDATE_SCENARIOS=1 npm test`로 다시 만드세요. 코드와 어긋나면 `npm test`가 실패합니다.

객체마다 상태도를 먼저 그리고, 그 아래에 이벤트별 시나리오를 적었습니다.

- **전이**: 이 상태에서 이 이벤트가 일어나면 저 상태가 된다.
- **유지**: 이 상태에서 이 이벤트가 일어나도 상태가 바뀌지 않는다 (그림에 선이 없는 칸).
- **경로**: 한 번의 실행이나 한 번의 사용이 지나가는 길 전체.
- **경계**: 상태도 밖의 경계 사례와 무작위 이벤트 검사.

시나리오는 모두 164개입니다. 같은 그림을 [개발자 안내](../app/developers/page.tsx) 페이지에서 볼 수 있습니다.

| 객체 | 상태 | 전이 | 시나리오 | 확인하는 곳 |
| --- | ---: | ---: | ---: | --- |
| [지출 기록](#expense) | 4 | 19 | 48 | `tests/machines.test.ts` |
| [지출 추가 화면](#add-flow) | 10 | 23 | 7 | `e2e/system.spec.ts` (브라우저) |
| [여러 장 올리기의 사진 한 장](#bulk-item) | 4 | 7 | 3 | `e2e/system.spec.ts` (브라우저) |
| [에이전트 실행 한 번 (서버)](#agent-run) | 3 | 9 | 6 | `tests/machines.test.ts` |
| [동기화 한 번 (기기)](#sync-run) | 2 | 9 | 7 | `tests/machines.test.ts` |
| [단체 공간 문서 (서버)](#sync-doc) | 2 | 3 | 15 | `tests/machines.test.ts` |
| [기기 사이의 기록 한 건](#sync-record) | 2 | 3 | 11 | `tests/machines.test.ts` |
| [후원자용 보기](#sponsor-view) | 3 | 4 | 8 | `tests/machines.test.ts` |
| [서명 원장 (기기별)](#ledger) | 2 | 10 | 15 | `tests/machines.test.ts` |
| [에이전트 호출 제한 (주소별)](#rate-limit) | 4 | 12 | 23 | `tests/machines.test.ts` |
| [출시 알림 신청](#waitlist) | 2 | 3 | 13 | `tests/machines.test.ts` |
| [화면 이동](#navigation) | 14 | 30 | 8 | `e2e/system.spec.ts` (브라우저) |

## 실행

```bash
npm test                 # 단위 테스트: 상태도와 실제 코드 견주기
npm run test:e2e         # 브라우저 테스트: 화면 상태도와 화면 이동
npm run test:repeat      # 단위 테스트를 여러 번 되풀이해 흔들리는 테스트가 없는지 확인
```

<a id="expense"></a>

## 지출 기록

상태는 저장하는 값이 아니라 증빙 유무, 확정 여부, 승인 여부에서 매번 계산합니다. 에이전트 결과를 반영하는 것만으로는 어느 상태에서도 바뀌지 않고, 승인된 기록의 내용이나 증빙을 바꾸면 승인이 풀립니다.

코드: `lib/status.ts · deriveStatus, confirmExpense, approveExpense, returnExpense, attachEvidence, detachEvidence, reopenForEdit`

```mermaid
stateDiagram-v2
  direction LR
  draft: 초안
  pending_approval: 승인 대기
  done: 완료
  needs_evidence: 증빙 보완
  deleted: 삭제됨
  [*] --> draft: 영수증 올림
  [*] --> needs_evidence: 증빙 없이 시작
  needs_evidence --> draft: 증빙 첨부 [확정 전]
  needs_evidence --> pending_approval: 증빙 보완 [확정됨]
  draft --> pending_approval: 내용 확정 [필수 정보 있음]
  pending_approval --> draft: 수정
  pending_approval --> draft: 승인자가 되돌림 [사유 있음]
  pending_approval --> done: 승인
  done --> pending_approval: 증빙 자료를 더 붙임
  done --> pending_approval: 증빙 자료 하나를 뗌 [다른 증빙 남음]
  draft --> needs_evidence: 마지막 증빙 자료를 뗌
  pending_approval --> needs_evidence: 마지막 증빙 자료를 뗌
  done --> needs_evidence: 마지막 증빙 자료를 뗌
  needs_evidence --> needs_evidence: 마지막 증빙 자료를 뗌
  done --> draft: 승인 뒤 수정
  draft --> deleted: 삭제
  pending_approval --> deleted: 삭제
  done --> deleted: 삭제
  needs_evidence --> deleted: 삭제
  deleted --> [*]
```

| ID | 종류 | 시작 상태 | 이벤트 | 기대 상태 |
| --- | --- | --- | --- | --- |
| `expense/T01` | 전이 | 시작 | 영수증 올림 | 초안 |
| `expense/T02` | 전이 | 시작 | 증빙 없이 시작 | 증빙 보완 |
| `expense/T03` | 전이 | 증빙 보완 | 증빙 첨부 [확정 전] | 초안 |
| `expense/T04` | 전이 | 증빙 보완 | 증빙 보완 [확정됨] | 승인 대기 |
| `expense/T05` | 전이 | 초안 | 내용 확정 [필수 정보 있음] | 승인 대기 |
| `expense/T06` | 전이 | 승인 대기 | 수정 | 초안 |
| `expense/T07` | 전이 | 승인 대기 | 승인자가 되돌림 [사유 있음] | 초안 |
| `expense/T08` | 전이 | 승인 대기 | 승인 | 완료 |
| `expense/T09` | 전이 | 완료 | 증빙 자료를 더 붙임 | 승인 대기 |
| `expense/T10` | 전이 | 완료 | 증빙 자료 하나를 뗌 [다른 증빙 남음] | 승인 대기 |
| `expense/T11` | 전이 | 초안 | 마지막 증빙 자료를 뗌 | 증빙 보완 |
| `expense/T12` | 전이 | 승인 대기 | 마지막 증빙 자료를 뗌 | 증빙 보완 |
| `expense/T13` | 전이 | 완료 | 마지막 증빙 자료를 뗌 | 증빙 보완 |
| `expense/T14` | 전이 | 증빙 보완 | 마지막 증빙 자료를 뗌 | 증빙 보완 |
| `expense/T15` | 전이 | 완료 | 승인 뒤 수정 | 초안 |
| `expense/T16` | 전이 | 초안 | 삭제 | 삭제됨 |
| `expense/T17` | 전이 | 승인 대기 | 삭제 | 삭제됨 |
| `expense/T18` | 전이 | 완료 | 삭제 | 삭제됨 |
| `expense/T19` | 전이 | 증빙 보완 | 삭제 | 삭제됨 |
| `expense/N01` | 유지 | 증빙 보완 | 되돌리기 시도 | 증빙 보완 |
| `expense/N02` | 유지 | 초안 | 되돌리기 시도 | 초안 |
| `expense/N03` | 유지 | 초안 | 증빙 자료를 더 붙임 | 초안 |
| `expense/N04` | 유지 | 초안 | 증빙 자료 하나를 뗌 (영수증은 남음) | 초안 |
| `expense/N05` | 유지 | 승인 대기 | 사유 없이 되돌리기 | 승인 대기 |
| `expense/N06` | 유지 | 승인 대기 | 증빙 자료를 더 붙임 | 승인 대기 |
| `expense/N07` | 유지 | 승인 대기 | 없는 자료를 떼려 함 | 승인 대기 |
| `expense/N08` | 유지 | 완료 | 승인한 뒤 되돌리기 시도 | 완료 |
| `expense/N09` | 유지 | 증빙 보완 | 증빙 없이 확정 | 증빙 보완 |
| `expense/N10` | 유지 | 증빙 보완 | 승인 시도 | 증빙 보완 |
| `expense/N11` | 유지 | 증빙 보완 | 수정 | 증빙 보완 |
| `expense/N12` | 유지 | 증빙 보완 | 에이전트 결과 반영 | 증빙 보완 |
| `expense/N13` | 유지 | 초안 | 다른 사진으로 바꿈 | 초안 |
| `expense/N14` | 유지 | 초안 | 필수 정보가 빠진 채 확정 | 초안 |
| `expense/N15` | 유지 | 초안 | 확정 전 승인 시도 | 초안 |
| `expense/N16` | 유지 | 초안 | 수정 | 초안 |
| `expense/N17` | 유지 | 초안 | 에이전트 결과 반영 | 초안 |
| `expense/N18` | 유지 | 승인 대기 | 다른 사진으로 바꿈 | 승인 대기 |
| `expense/N19` | 유지 | 승인 대기 | 다시 확정 | 승인 대기 |
| `expense/N20` | 유지 | 승인 대기 | 에이전트 결과 반영 | 승인 대기 |
| `expense/N21` | 유지 | 완료 | 다른 사진으로 바꿈 | 완료 |
| `expense/N22` | 유지 | 완료 | 다시 확정 | 완료 |
| `expense/N23` | 유지 | 완료 | 다시 승인 | 완료 |
| `expense/N24` | 유지 | 완료 | 에이전트 결과 반영 | 완료 |

| ID | 종류 | 시나리오 |
| --- | --- | --- |
| `expense/X01` | 경계 | 승인 권한: 혼자 쓰는 기기는 누구나, 단체 공간은 승인자 역할이면서 올린 사람이 아닐 때만 (등록자도 승인 설정을 켜면 누구나) |
| `expense/X02` | 경계 | 금액이 0이거나 비어 있으면 필수 정보가 빠진 것으로 보고, 음수(환불)는 받는다 |
| `expense/X03` | 경계 | 대체 증빙은 사유가 공백뿐이면 증빙이 없는 것으로 본다 |
| `expense/X04` | 경계 | 변경 이력은 최근 20줄만 남는다 |
| `expense/W01` | 경계 | 무작위 이벤트 400번 × 씨앗 5개: 그림에 없는 전이가 없다 |

<a id="add-flow"></a>

## 지출 추가 화면

에이전트가 실패하거나 묻는 중에도 언제든 직접 입력으로 넘어가 끝까지 저장할 수 있습니다. 저장한 뒤에는 같은 거래의 자료를 더 붙일 수 있습니다.

코드: `app/app/page.tsx · step, phase`

```mermaid
stateDiagram-v2
  direction LR
  upload: 영수증 올리기
  mask: 가릴 부분 확인
  running: 에이전트 실행 중
  failed: 에이전트 실패
  alt: 대체 증빙
  ask: 질문
  saved: 저장됨
  bundle: 증빙 묶음 확인
  edit: 직접 입력
  attach: 자료 붙이기
  end: 검토 목록으로
  to_detail: 지출 상세로
  [*] --> upload: + 지출 추가
  upload --> mask: 다음  가릴 부분 확인
  mask --> upload: 이전
  upload --> alt: 영수증이 없어요
  mask --> running: 에이전트에게 맡기기
  alt --> running: 에이전트에게 맡기기
  alt --> edit: 직접 입력
  running --> ask: 에이전트가 물음
  ask --> running: 답하고 계속
  ask --> edit: 직접 입력으로 전환
  running --> bundle: 에이전트가 정리를 마침
  running --> failed: 에이전트 오류
  failed --> running: 다시 시도
  failed --> edit: 직접 입력으로 계속
  bundle --> edit: 수정
  edit --> bundle: 증빙 묶음으로 돌아가기
  bundle --> saved: 내용 확정
  edit --> saved: 내용 확정
  saved --> upload: 지출 하나 더 추가
  saved --> end: 검토 목록 보기
  saved --> attach: 거래명세서 등 자료 붙이기
  attach --> to_detail: 이 지출에 붙이기
  attach --> to_detail: 취소
  end --> [*]
  to_detail --> [*]
```

| ID | 종류 | 시나리오 |
| --- | --- | --- |
| `add-flow/P01` | 경로 | 영수증을 올리고, 에이전트의 질문에 답하고, 확정한다: 시작 —+ 지출 추가→ 영수증 올리기 —다음: 가릴 부분 확인→ 가릴 부분 확인 —이전→ 영수증 올리기 —다음: 가릴 부분 확인→ 가릴 부분 확인 —에이전트에게 맡기기→ 에이전트 실행 중 —에이전트가 물음→ 질문 —답하고 계속→ 에이전트 실행 중 —에이전트가 정리를 마침→ 증빙 묶음 확인 —내용 확정→ 저장됨 —검토 목록 보기→ 검토 목록으로 |
| `add-flow/P02` | 경로 | 에이전트가 거듭 실패해도 직접 입력으로 저장하고, 하나 더 추가한다: 시작 —+ 지출 추가→ 영수증 올리기 —다음: 가릴 부분 확인→ 가릴 부분 확인 —에이전트에게 맡기기→ 에이전트 실행 중 —에이전트 오류→ 에이전트 실패 —다시 시도→ 에이전트 실행 중 —에이전트 오류→ 에이전트 실패 —직접 입력으로 계속→ 직접 입력 —내용 확정→ 저장됨 —지출 하나 더 추가→ 영수증 올리기 |
| `add-flow/P03` | 경로 | 영수증 없이 맡기고, 증빙 묶음에서 고쳤다가 돌아와 확정한다: 시작 —+ 지출 추가→ 영수증 올리기 —영수증이 없어요→ 대체 증빙 —에이전트에게 맡기기→ 에이전트 실행 중 —에이전트가 정리를 마침→ 증빙 묶음 확인 —수정→ 직접 입력 —증빙 묶음으로 돌아가기→ 증빙 묶음 확인 —내용 확정→ 저장됨 —검토 목록 보기→ 검토 목록으로 |
| `add-flow/P04` | 경로 | 영수증 없이 처음부터 직접 입력한다: 시작 —+ 지출 추가→ 영수증 올리기 —영수증이 없어요→ 대체 증빙 —직접 입력→ 직접 입력 —내용 확정→ 저장됨 —검토 목록 보기→ 검토 목록으로 |
| `add-flow/P06` | 경로 | 저장한 뒤 거래명세서를 붙인다: 시작 —+ 지출 추가→ 영수증 올리기 —영수증이 없어요→ 대체 증빙 —직접 입력→ 직접 입력 —내용 확정→ 저장됨 —거래명세서 등 자료 붙이기→ 자료 붙이기 —이 지출에 붙이기→ 지출 상세로 |
| `add-flow/P07` | 경로 | 자료 붙이기를 열었다가 그만둔다: 시작 —+ 지출 추가→ 영수증 올리기 —영수증이 없어요→ 대체 증빙 —직접 입력→ 직접 입력 —내용 확정→ 저장됨 —거래명세서 등 자료 붙이기→ 자료 붙이기 —취소→ 지출 상세로 |
| `add-flow/P05` | 경로 | 에이전트가 묻는 중에 직접 입력으로 넘어간다: 시작 —+ 지출 추가→ 영수증 올리기 —다음: 가릴 부분 확인→ 가릴 부분 확인 —에이전트에게 맡기기→ 에이전트 실행 중 —에이전트가 물음→ 질문 —직접 입력으로 전환→ 직접 입력 —내용 확정→ 저장됨 —검토 목록 보기→ 검토 목록으로 |

<a id="bulk-item"></a>

## 여러 장 올리기의 사진 한 장

두 장씩 나란히 에이전트에 맡깁니다. 실패한 사진은 목록에 남아 다시 맡길 수 있고, 한 장이 실패해도 나머지는 계속 진행합니다.

코드: `app/app/page.tsx · BulkItem.state, runBulk`

```mermaid
stateDiagram-v2
  direction LR
  ready: 대기
  running: 정리 중
  done: 완료
  removed: 뺌
  error: 실패
  drafted: 초안으로 넘어감
  [*] --> ready: 사진 선택
  ready --> running: 에이전트에게 맡기기
  running --> done: 초안으로 정리됨
  running --> error: 정리 실패
  error --> running: 다시 맡기기
  ready --> removed: 빼기
  done --> drafted: 지출 목록으로
  removed --> [*]
  drafted --> [*]
```

| ID | 종류 | 시나리오 |
| --- | --- | --- |
| `bulk-item/P01` | 경로 | 사진을 맡겨 초안으로 정리하고 목록으로 돌아간다: 시작 —사진 선택→ 대기 —에이전트에게 맡기기→ 정리 중 —초안으로 정리됨→ 완료 —지출 목록으로→ 초안으로 넘어감 |
| `bulk-item/P02` | 경로 | 실패한 사진을 다시 맡겨 정리한다: 시작 —사진 선택→ 대기 —에이전트에게 맡기기→ 정리 중 —정리 실패→ 실패 —다시 맡기기→ 정리 중 —초안으로 정리됨→ 완료 —지출 목록으로→ 초안으로 넘어감 |
| `bulk-item/P03` | 경로 | 맡기기 전에 사진을 뺀다: 시작 —사진 선택→ 대기 —빼기→ 뺌 |

<a id="agent-run"></a>

## 에이전트 실행 한 번 (서버)

서버는 실행 사이에 아무것도 저장하지 않습니다. 질문이 있으면 도구 호출을 남긴 채 run을 끝내고, 화면이 답을 붙여 새 run을 시작합니다.

코드: `lib/agui-server.ts · handleExpenseRun, lib/agent.ts · runExpenseAgent`

```mermaid
stateDiagram-v2
  direction LR
  received: 요청 받음
  running: 실행 중
  done: 완료
  rejected: 거절
  asking: 답을 기다림
  error: 오류
  [*] --> received: POST
  received --> rejected: 형식 오류 (400)
  received --> rejected: 호출 제한 (429)
  received --> running: RUN_STARTED
  running --> running: 도구 실행 (기록 채움·지난 기록·점검·검색)
  running --> asking: ask_user 호출
  asking --> received: 답을 붙여 다시 실행
  running --> error: Liner 오류
  running --> done: 정리 마침 (턴 한도 포함)
  done --> [*]
  rejected --> [*]
  error --> [*]
```

| ID | 종류 | 시나리오 |
| --- | --- | --- |
| `agent-run/P01` | 경로 | 형식이 틀린 요청은 실행하지 않고 400으로 거절한다: 시작 —POST→ 요청 받음 —형식 오류 (400)→ 거절 |
| `agent-run/P02` | 경로 | 호출 제한에 걸리면 실행하지 않고 429로 거절한다: 시작 —POST→ 요청 받음 —호출 제한 (429)→ 거절 |
| `agent-run/P03` | 경로 | 묻지 않고 끝까지 정리한다: 시작 —POST→ 요청 받음 —RUN_STARTED→ 실행 중 —도구 실행 (기록 채움·지난 기록·점검·검색)→ 실행 중 —정리 마침 (턴 한도 포함)→ 완료 |
| `agent-run/P04` | 경로 | 모르는 것을 묻고, 답을 받아 새 run에서 마무리한다: 시작 —POST→ 요청 받음 —RUN_STARTED→ 실행 중 —도구 실행 (기록 채움·지난 기록·점검·검색)→ 실행 중 —ask_user 호출→ 답을 기다림 —답을 붙여 다시 실행→ 요청 받음 —RUN_STARTED→ 실행 중 —도구 실행 (기록 채움·지난 기록·점검·검색)→ 실행 중 —정리 마침 (턴 한도 포함)→ 완료 |
| `agent-run/P05` | 경로 | Liner가 오류를 내면 스트림 안의 RUN_ERROR로 알린다: 시작 —POST→ 요청 받음 —RUN_STARTED→ 실행 중 —Liner 오류→ 오류 |
| `agent-run/P06` | 경로 | 모델이 끝내지 않아도 턴 한도에서 마무리한다: 시작 —POST→ 요청 받음 —RUN_STARTED→ 실행 중 —도구 실행 (기록 채움·지난 기록·점검·검색)→ 실행 중 —정리 마침 (턴 한도 포함)→ 완료 |

<a id="sync-run"></a>

## 동기화 한 번 (기기)

받아서 합치고, 합친 것을 올립니다. 다른 기기가 먼저 올렸으면 다시 받아 합치며, 네 번 이어지면 그만둡니다. 실패해도 기기의 기록은 그대로입니다.

코드: `lib/sync-client.ts · syncNow`

```mermaid
stateDiagram-v2
  direction LR
  fetching: 받는 중
  saving: 올리는 중
  synced: 맞춰짐
  failed: 실패
  [*] --> fetching: 동기화 시작
  fetching --> saving: 받아서 합침
  fetching --> saving: 새 공간
  saving --> fetching: 다른 기기가 먼저 (409)
  saving --> synced: 저장됨
  fetching --> failed: 열쇠가 달라 열지 못함
  fetching --> failed: 서버 오류
  saving --> failed: 저장 실패
  saving --> failed: 409가 네 번 이어짐
  synced --> [*]
  failed --> [*]
```

| ID | 종류 | 시나리오 |
| --- | --- | --- |
| `sync-run/P01` | 경로 | 새 단체 공간에 처음 올린다: 시작 —동기화 시작→ 받는 중 —새 공간→ 올리는 중 —저장됨→ 맞춰짐 |
| `sync-run/P02` | 경로 | 이미 있는 공간과 맞춘다: 시작 —동기화 시작→ 받는 중 —받아서 합침→ 올리는 중 —저장됨→ 맞춰짐 |
| `sync-run/P03` | 경로 | 다른 기기가 먼저 올려 한 번 다시 받는다: 시작 —동기화 시작→ 받는 중 —받아서 합침→ 올리는 중 —다른 기기가 먼저 (409)→ 받는 중 —받아서 합침→ 올리는 중 —저장됨→ 맞춰짐 |
| `sync-run/P04` | 경로 | 충돌이 네 번 이어지면 그만둔다: 시작 —동기화 시작→ 받는 중 —받아서 합침→ 올리는 중 —다른 기기가 먼저 (409)→ 받는 중 —받아서 합침→ 올리는 중 —다른 기기가 먼저 (409)→ 받는 중 —받아서 합침→ 올리는 중 —다른 기기가 먼저 (409)→ 받는 중 —받아서 합침→ 올리는 중 —409가 네 번 이어짐→ 실패 |
| `sync-run/P05` | 경로 | 초대 링크의 열쇠가 달라 열지 못한다: 시작 —동기화 시작→ 받는 중 —열쇠가 달라 열지 못함→ 실패 |
| `sync-run/P06` | 경로 | 받는 중 서버 오류: 시작 —동기화 시작→ 받는 중 —서버 오류→ 실패 |
| `sync-run/P07` | 경로 | 올리는 중 서버 오류: 시작 —동기화 시작→ 받는 중 —새 공간→ 올리는 중 —저장 실패→ 실패 |

<a id="sync-doc"></a>

## 단체 공간 문서 (서버)

서버는 암호문과 버전 번호만 가집니다. 마지막으로 읽은 버전 위에만 쓸 수 있고, 덮어쓰지 않고 버전마다 새로 씁니다.

코드: `lib/sync-store.ts · getDoc, putDoc`

```mermaid
stateDiagram-v2
  direction LR
  none: 없음 (404)
  stored: 저장됨 (버전 n)
  [*] --> none: 주소·열쇠 만들기
  none --> stored: 첫 저장 [기준 버전 0]
  stored --> stored: 다음 저장 [기준 버전 = n]
```

| ID | 종류 | 시작 상태 | 이벤트 | 기대 상태 |
| --- | --- | --- | --- | --- |
| `sync-doc/T01` | 전이 | 시작 | 주소·열쇠 만들기 | 없음 (404) |
| `sync-doc/T02` | 전이 | 없음 (404) | 첫 저장 [기준 버전 0] | 저장됨 (버전 n) |
| `sync-doc/T03` | 전이 | 저장됨 (버전 n) | 다음 저장 [기준 버전 = n] | 저장됨 (버전 n) |
| `sync-doc/N01` | 유지 | 없음 (404) | 없는 버전 위에 저장 (409) | 없음 (404) |
| `sync-doc/N02` | 유지 | 없음 (404) | 쓰기 증표 없이 저장 (401) | 없음 (404) |
| `sync-doc/N03` | 유지 | 없음 (404) | 내용 없이 저장 (400) | 없음 (404) |
| `sync-doc/N04` | 유지 | 없음 (404) | 너무 큰 문서 (413) | 없음 (404) |
| `sync-doc/N05` | 유지 | 저장됨 (버전 n) | 옛 버전 위에 저장 (409, 최신 내용을 돌려줌) | 저장됨 (버전 n) |
| `sync-doc/N06` | 유지 | 저장됨 (버전 n) | 다른 열쇠의 쓰기 증표 (403) | 저장됨 (버전 n) |
| `sync-doc/N07` | 유지 | 저장됨 (버전 n) | 쓰기 증표 없이 저장 (401) | 저장됨 (버전 n) |
| `sync-doc/N08` | 유지 | 저장됨 (버전 n) | 너무 큰 문서 (413) | 저장됨 (버전 n) |
| `sync-doc/N09` | 유지 | 저장됨 (버전 n) | 읽기 | 저장됨 (버전 n) |

| ID | 종류 | 시나리오 |
| --- | --- | --- |
| `sync-doc/X01` | 경계 | 같은 버전 위에 두 기기가 동시에 쓰면 한쪽만 성공한다 |
| `sync-doc/X02` | 경계 | 오래된 버전은 세 개만 남기고 지운다 |
| `sync-doc/X03` | 경계 | 잘못된 주소는 400, 저장소가 없으면 503 |

<a id="sync-record"></a>

## 기기 사이의 기록 한 건

같은 기록은 더 늦게 바뀐 쪽이 남습니다. 삭제는 그 뒤에 바뀌지 않았을 때만 적용하고, 삭제 뒤에 다시 고친 기록은 살립니다.

코드: `lib/sync-merge.ts · mergeExpenses`

```mermaid
stateDiagram-v2
  direction LR
  alive: 있음
  deleted: 삭제됨
  [*] --> alive: 한 기기에서 올림
  alive --> deleted: 다른 기기에서 삭제 [수정보다 늦음]
  deleted --> alive: 삭제 뒤 다시 고침
```

| ID | 종류 | 시작 상태 | 이벤트 | 기대 상태 |
| --- | --- | --- | --- | --- |
| `sync-record/T01` | 전이 | 시작 | 한 기기에서 올림 | 있음 |
| `sync-record/T02` | 전이 | 있음 | 다른 기기에서 삭제 [수정보다 늦음] | 삭제됨 |
| `sync-record/T03` | 전이 | 삭제됨 | 삭제 뒤 다시 고침 | 있음 |
| `sync-record/N01` | 유지 | 있음 | 다른 기기가 더 늦게 고침 → 그쪽 내용 | 있음 |
| `sync-record/N02` | 유지 | 있음 | 다른 기기의 사본이 더 오래됨 → 내 내용 | 있음 |
| `sync-record/N03` | 유지 | 있음 | 같은 시각에 바뀜 → 내 내용 | 있음 |
| `sync-record/N04` | 유지 | 있음 | 수정보다 이른 삭제 → 삭제 기록을 버림 | 있음 |
| `sync-record/N05` | 유지 | 삭제됨 | 다른 기기도 삭제 → 더 늦은 시각을 남김 | 삭제됨 |
| `sync-record/N06` | 유지 | 삭제됨 | 다른 기기에 옛 사본이 남아 있음 → 되살아나지 않음 | 삭제됨 |
| `sync-record/N07` | 유지 | 삭제됨 | 시각이 없는 사본 → 되살아나지 않음 | 삭제됨 |

| ID | 종류 | 시나리오 |
| --- | --- | --- |
| `sync-record/X01` | 경계 | 서로 다른 기록은 모두 남고, 합친 결과는 순서와 무관하다 |

<a id="sponsor-view"></a>

## 후원자용 보기

켜면 동기화할 때 결산보고서와 가린 사진을 후원자용 열쇠로 암호화해 올립니다. 끄면 닫힘 표시로 바꿔 올리고, 켠 적이 없으면 아무것도 올리지 않습니다.

코드: `lib/sync-client.ts · syncNow, lib/sponsor-view.ts · buildViewBundle`

```mermaid
stateDiagram-v2
  direction LR
  unpublished: 올린 적 없음
  open: 열림
  closed: 닫힘
  [*] --> unpublished: 단체 공간 만들기
  unpublished --> open: 켜고 동기화
  open --> closed: 끄고 동기화
  closed --> open: 다시 켜고 동기화
```

| ID | 종류 | 시작 상태 | 이벤트 | 기대 상태 |
| --- | --- | --- | --- | --- |
| `sponsor-view/T01` | 전이 | 시작 | 단체 공간 만들기 | 올린 적 없음 |
| `sponsor-view/T02` | 전이 | 올린 적 없음 | 켜고 동기화 | 열림 |
| `sponsor-view/T03` | 전이 | 열림 | 끄고 동기화 | 닫힘 |
| `sponsor-view/T04` | 전이 | 닫힘 | 다시 켜고 동기화 | 열림 |
| `sponsor-view/N01` | 유지 | 올린 적 없음 | 켜지 않고 동기화 → 아무것도 올리지 않음 | 올린 적 없음 |
| `sponsor-view/N02` | 유지 | 열림 | 바뀐 것 없이 다시 동기화 → 다시 올리지 않음 | 열림 |
| `sponsor-view/N03` | 유지 | 닫힘 | 꺼 둔 채 다시 동기화 → 다시 올리지 않음 | 닫힘 |

| ID | 종류 | 시나리오 |
| --- | --- | --- |
| `sponsor-view/X01` | 경계 | 열려 있을 때 기록이 바뀌면 후원자용 자료도 새로 올라간다 |

<a id="ledger"></a>

## 서명 원장 (기기별)

기기마다 원장이 하나 있고 줄마다 앞줄의 해시와 서명이 붙습니다. 한 줄이라도 고치거나 빼면 검증에서 드러나고, 다른 기기는 그 사본을 받지 않습니다.

코드: `lib/ledger.ts · appendEntry, verifyChain, mergeLedgers`

```mermaid
stateDiagram-v2
  direction LR
  empty: 빈 원장
  valid: 유효 (n줄)
  rejected: 받지 않음
  [*] --> empty: 기기 열쇠 만들기
  empty --> valid: 기록 서명
  empty --> valid: 승인 서명
  empty --> valid: 삭제 서명
  valid --> valid: 기록 서명
  valid --> valid: 승인 서명
  valid --> valid: 삭제 서명
  valid --> rejected: 줄을 고침
  valid --> rejected: 중간 줄을 뺌
  valid --> rejected: 남의 열쇠로 서명
  rejected --> [*]
```

| ID | 종류 | 시작 상태 | 이벤트 | 기대 상태 |
| --- | --- | --- | --- | --- |
| `ledger/T01` | 전이 | 시작 | 기기 열쇠 만들기 | 빈 원장 |
| `ledger/T02` | 전이 | 빈 원장 | 기록 서명 | 유효 (n줄) |
| `ledger/T03` | 전이 | 빈 원장 | 승인 서명 | 유효 (n줄) |
| `ledger/T04` | 전이 | 빈 원장 | 삭제 서명 | 유효 (n줄) |
| `ledger/T05` | 전이 | 유효 (n줄) | 기록 서명 | 유효 (n줄) |
| `ledger/T06` | 전이 | 유효 (n줄) | 승인 서명 | 유효 (n줄) |
| `ledger/T07` | 전이 | 유효 (n줄) | 삭제 서명 | 유효 (n줄) |
| `ledger/T08` | 전이 | 유효 (n줄) | 줄을 고침 | 받지 않음 |
| `ledger/T09` | 전이 | 유효 (n줄) | 중간 줄을 뺌 | 받지 않음 |
| `ledger/T10` | 전이 | 유효 (n줄) | 남의 열쇠로 서명 | 받지 않음 |

| ID | 종류 | 시나리오 |
| --- | --- | --- |
| `ledger/X01` | 경계 | 열쇠를 가진 기기가 앞줄을 다른 내용으로 바꿔 끼워도 뒷줄의 해시와 이어지지 않아 드러난다 |
| `ledger/X02` | 경계 | 꼬리를 잘라 낸 사본은 그 자체로는 유효하지만, 더 긴 사본을 가진 기기가 지킨다 |
| `ledger/X03` | 경계 | 같은 순번에 다른 줄이 있으면(갈라진 원장) 문제로 알리고 이 기기의 사본을 지킨다 |
| `ledger/X04` | 경계 | 기기마다 원장이 따로 있어 서로의 줄과 충돌하지 않는다 |
| `ledger/X05` | 경계 | 열쇠 id와 맞지 않는 공개 열쇠로 바꿔 넣은 원장은 받지 않는다 |

<a id="rate-limit"></a>

## 에이전트 호출 제한 (주소별)

한 주소가 몰아 부르거나 하루 한도를 넘으면 429로 거절합니다. 거절된 호출은 횟수에 넣지 않습니다. 전체 한도, 하루 한도, 10분 한도 순서로 봅니다.

코드: `lib/rate-limit.ts · createLimiter`

```mermaid
stateDiagram-v2
  direction LR
  open: 받음
  burst: 잠시 거절
  global: 전체 거절
  daily: 하루 거절
  [*] --> open: 첫 호출
  open --> open: 호출 [한도 안]
  open --> burst: 호출 [10분 한도 참]
  burst --> open: 10분 뒤 호출
  burst --> open: 하루 뒤 호출
  open --> daily: 호출 [하루 한도 참]
  daily --> open: 하루 뒤 호출
  open --> global: 호출 [전체 한도 참]
  burst --> global: 호출 [전체 한도 참]
  global --> global: 호출 [전체 한도 참]
  daily --> global: 호출 [전체 한도 참]
  global --> open: 하루 뒤 호출
```

| ID | 종류 | 시작 상태 | 이벤트 | 기대 상태 |
| --- | --- | --- | --- | --- |
| `rate-limit/T01` | 전이 | 시작 | 첫 호출 | 받음 |
| `rate-limit/T02` | 전이 | 받음 | 호출 [한도 안] | 받음 |
| `rate-limit/T03` | 전이 | 받음 | 호출 [10분 한도 참] | 잠시 거절 |
| `rate-limit/T04` | 전이 | 잠시 거절 | 10분 뒤 호출 | 받음 |
| `rate-limit/T05` | 전이 | 잠시 거절 | 하루 뒤 호출 | 받음 |
| `rate-limit/T06` | 전이 | 받음 | 호출 [하루 한도 참] | 하루 거절 |
| `rate-limit/T07` | 전이 | 하루 거절 | 하루 뒤 호출 | 받음 |
| `rate-limit/T08` | 전이 | 받음 | 호출 [전체 한도 참] | 전체 거절 |
| `rate-limit/T09` | 전이 | 잠시 거절 | 호출 [전체 한도 참] | 전체 거절 |
| `rate-limit/T10` | 전이 | 전체 거절 | 호출 [전체 한도 참] | 전체 거절 |
| `rate-limit/T11` | 전이 | 하루 거절 | 호출 [전체 한도 참] | 전체 거절 |
| `rate-limit/T12` | 전이 | 전체 거절 | 하루 뒤 호출 | 받음 |
| `rate-limit/N01` | 유지 | 받음 | 10분 뒤 호출 | 받음 |
| `rate-limit/N02` | 유지 | 받음 | 하루 뒤 호출 | 받음 |
| `rate-limit/N03` | 유지 | 잠시 거절 | 거절된 뒤 곧바로 다시 호출 (횟수에 넣지 않음) | 잠시 거절 |
| `rate-limit/N04` | 유지 | 하루 거절 | 다시 호출 | 하루 거절 |
| `rate-limit/N05` | 유지 | 하루 거절 | 10분 뒤 호출 (하루 한도는 풀리지 않음) | 하루 거절 |
| `rate-limit/N06` | 유지 | 전체 거절 | 다시 호출 | 전체 거절 |
| `rate-limit/N07` | 유지 | 전체 거절 | 10분 뒤 호출 (전체 한도는 풀리지 않음) | 전체 거절 |

| ID | 종류 | 시나리오 |
| --- | --- | --- |
| `rate-limit/X01` | 경계 | 한 주소가 막혀도 다른 주소는 받는다 |
| `rate-limit/X02` | 경계 | 실제 한도: 10분에 80번, 하루 400번, 전체 3,000번 |
| `rate-limit/X03` | 경계 | 거절은 429, Retry-After, CORS 헤더, 한국어 안내로 돌려준다 |
| `rate-limit/W01` | 경계 | 무작위 이벤트 300번 × 씨앗 5개: 그림에 없는 전이가 없다 |

<a id="waitlist"></a>

## 출시 알림 신청

동의한 이메일만 한 번 저장하고, 취소하면 지웁니다. 응답으로는 이미 등록된 이메일인지 알 수 없습니다.

코드: `lib/waitlist.ts · joinWaitlist, leaveWaitlist`

```mermaid
stateDiagram-v2
  direction LR
  off: 미등록
  on: 등록됨
  [*] --> off: 소개 페이지를 엶
  off --> on: 동의하고 신청
  on --> off: 신청 취소
```

| ID | 종류 | 시작 상태 | 이벤트 | 기대 상태 |
| --- | --- | --- | --- | --- |
| `waitlist/T01` | 전이 | 시작 | 소개 페이지를 엶 | 미등록 |
| `waitlist/T02` | 전이 | 미등록 | 동의하고 신청 | 등록됨 |
| `waitlist/T03` | 전이 | 등록됨 | 신청 취소 | 미등록 |
| `waitlist/N01` | 유지 | 미등록 | 이메일이 이상함 (400) | 미등록 |
| `waitlist/N02` | 유지 | 미등록 | 동의 없이 신청 (400) | 미등록 |
| `waitlist/N03` | 유지 | 미등록 | 숨은 칸을 채운 자동 프로그램 (200이지만 저장하지 않음) | 미등록 |
| `waitlist/N04` | 유지 | 미등록 | 등록한 적 없는 이메일을 취소 (200, 등록 여부를 알려 주지 않음) | 미등록 |
| `waitlist/N05` | 유지 | 등록됨 | 같은 이메일로 다시 신청 (한 번만 저장, 처음 동의한 시각 유지) | 등록됨 |
| `waitlist/N06` | 유지 | 등록됨 | 다른 이메일을 취소 | 등록됨 |
| `waitlist/N07` | 유지 | 등록됨 | 이상한 이메일로 취소 (400) | 등록됨 |

| ID | 종류 | 시나리오 |
| --- | --- | --- |
| `waitlist/X01` | 경계 | 저장소가 연결되지 않았으면 503으로 알리고 아무것도 받지 않는다 |
| `waitlist/X02` | 경계 | 너무 긴 값은 잘라서 저장한다 |
| `waitlist/W01` | 경계 | 무작위 이벤트 120번 × 씨앗 5개: 그림에 없는 전이가 없다 |

<a id="navigation"></a>

## 화면과 화면 사이 (화면 이동)

주소는 다섯 개(/, /app, /developers, /r, /v)이고, /app 안의 화면은 주소가 바뀌지 않고 상태로 바뀝니다. 화살표의 이름은 누르는 버튼입니다.

```mermaid
flowchart LR
  landing["소개 페이지  /"]
  entry{{"첫 화면 고르기"}}
  intro["시작 화면"]
  join["단체 공간 참여"]
  developers["개발자 안내"]
  settings["설정"]
  list["지출 목록"]
  detail["지출 상세"]
  report["결산보고서"]
  guide["사용 안내"]
  sync_api[/"/api/sync"/]
  bulk["여러 장 올리기"]
  add["지출 추가"]
  review["검토"]
  shared["공유 보고서  /r"]
  viewer["후원자용 보기  /v"]
  expense_api[/"/api/agent/expense"/]
  close_api[/"/api/agent/close"/]
  landing -->|"지금 써 보기"| entry
  landing -->|"개발자 안내"| developers
  landing -->|"사용 안내"| guide
  entry -->|"처음 방문"| intro
  entry -->|"초대 링크"| join
  entry -->|"기록 있음"| list
  intro -->|"시작하기"| list
  settings -->|"소개 다시 보기"| intro
  join -->|"참여하기"| list
  list <-->|"설정"| settings
  list <-->|"기록 선택"| detail
  list <-->|"결산보고서"| report
  list <-->|"여러 장"| bulk
  list <-->|"+ 지출 추가"| add
  list <-->|"검토 목록"| review
  detail -->|"수정·자료"| add
  add -->|"검토 목록 보기"| review
  review <-->|"보고서 보기"| report
  settings --> developers
  report -->|"공유 링크"| shared
  settings -->|"단체 공간"| sync_api
  sync_api -->|"후원자용 자료"| viewer
  add -->|"맡기기"| expense_api
  bulk -->|"한 장씩"| expense_api
  review -->|"마감 점검"| close_api
```

| ID | 시나리오 | 지나는 길 |
| --- | --- | --- |
| `navigation/P01` | 소개 페이지에서 앱으로 들어가 데모로 시작한다 | 소개 페이지  / —지금 써 보기→ 첫 화면 고르기 —/app 열기 (기기에 기록 없음)→ 시작 화면 —데모 데이터 불러오기→ 지출 목록 |
| `navigation/P02` | 소개 페이지에서 개발자 안내와 사용 안내로 간다 | 소개 페이지  / —개발자 안내 보기→ 개발자 안내 —사용 안내 보기→ 사용 안내 |
| `navigation/P03` | 기록이 있는 기기는 다시 열면 바로 목록이다 | 첫 화면 고르기 —/app 열기 (기기에 기록 없음)→ 시작 화면 —데모 데이터 불러오기→ 지출 목록 —/app 열기 (기록 있음)→ 지출 목록 |
| `navigation/P04` | 목록에서 모든 화면을 오간다 | 첫 화면 고르기 —/app 열기 (기기에 기록 없음)→ 시작 화면 —데모 데이터 불러오기→ 지출 목록 —설정→ 설정 —지출 목록으로→ 지출 목록 —기록 한 줄→ 지출 상세 —지출 목록으로→ 지출 목록 —결산보고서→ 결산보고서 —지출 목록으로→ 지출 목록 —영수증 여러 장 올리기→ 여러 장 올리기 —지출 목록으로→ 지출 목록 —+ 지출 추가→ 지출 추가 —취소→ 지출 목록 —검토 목록→ 검토 —지출 목록으로→ 지출 목록 |
| `navigation/P05` | 상세에서 고쳐 저장하고, 검토를 거쳐 보고서를 공유한다 | 첫 화면 고르기 —/app 열기 (기기에 기록 없음)→ 시작 화면 —데모 데이터 불러오기→ 지출 목록 —기록 한 줄→ 지출 상세 —수정→ 지출 추가 —검토 목록 보기→ 검토 —결산보고서 보기→ 결산보고서 —검토 목록으로→ 검토 —결산보고서 보기→ 결산보고서 —공유 링크 만들기→ 공유 보고서  /r |
| `navigation/P06` | 설정에서 소개를 다시 보고, 개발자 안내로 간다 | 첫 화면 고르기 —/app 열기 (기기에 기록 없음)→ 시작 화면 —데모 데이터 불러오기→ 지출 목록 —설정→ 설정 —소개 다시 보기→ 시작 화면 —데모 데이터 불러오기→ 지출 목록 —설정→ 설정 —개발자 안내 (에이전트 API)→ 개발자 안내 |
| `navigation/P07` | 설정에서 단체 공간을 만들고, 다른 기기가 초대 링크로 참여한다 | 첫 화면 고르기 —/app 열기 (기기에 기록 없음)→ 시작 화면 —데모 데이터 불러오기→ 지출 목록 —설정→ 설정 —단체 공간 만들기→ /api/sync —/app#join=… 열기→ 단체 공간 참여 —참여하기→ 지출 목록 |
| `navigation/P08` | 검토에서 마감 점검을, 지출 추가에서 에이전트를 부른다 | 첫 화면 고르기 —/app 열기 (기기에 기록 없음)→ 시작 화면 —데모 데이터 불러오기→ 지출 목록 —검토 목록→ 검토 —마감 점검 맡기기→ /api/agent/close —지출 목록으로→ 지출 목록 —+ 지출 추가→ 지출 추가 —에이전트에게 맡기기→ /api/agent/expense |

## 영수증 한 장이 결산보고서가 되기까지 (잡플로우)

누가 무엇을 하고, 어느 쪽이 처리해 무엇을 돌려주는지 순서대로 그린 그림입니다. 에이전트는 채우고 묻고 찾기만 하고, 확정과 승인은 사람이 합니다.

```mermaid
flowchart TB
  subgraph L0["총무 (등록자)"]
    j_upload(["영수증 올리기"])
    j_answer(["질문에 답하기"])
    j_confirm(["내용 확정"])
    j_close(["마감 점검 요청"])
    j_share(["결산보고서 공유"])
  end
  subgraph L1["열린영수증 앱 (기기)"]
    j_mask["민감정보 가리기"]
    j_save["저장·원장에 서명"]
    j_sync>"암호화해 동기화"]
    j_approve_sign["승인 서명·동기화"]
    j_report["보고서·지문 만들기"]
  end
  subgraph L2["에이전트 서버 (Liner)"]
    j_fill["기록 채우기·지침 검색"]
    j_ask[["모르는 것만 질문"]]
    j_resume["답을 받아 이어서 정리"]
    j_bundle[["증빙 묶음 초안"]]
    j_close_run["기록 전체 점검"]
    j_brief[["브리핑·보완 요청 초안"]]
  end
  subgraph L3["승인자"]
    j_approve(["승인"])
  end
  subgraph L4["후원자·지원기관"]
    j_link>"공유 링크·후원자 보기"]
  end
  j_upload --> j_mask
  j_mask -->|"가린 사진만"| j_fill
  j_fill -.-> j_ask
  j_ask -->|"ask_user"| j_answer
  j_answer -->|"답"| j_resume
  j_resume -.-> j_bundle
  j_bundle -->|"사람이 확인"| j_confirm
  j_confirm --> j_save
  j_save --> j_sync
  j_sync -->|"승인 대기"| j_approve
  j_approve --> j_approve_sign
  j_approve_sign -->|"월말"| j_close
  j_close --> j_close_run
  j_close_run -.-> j_brief
  j_brief --> j_share
  j_share --> j_report
  j_report -->|"링크"| j_link
```

잡플로우 전체는 `e2e/demo.spec.ts`의 시연 시나리오(영수증 → 에이전트 → 확정 → 승인 → 마감 점검 → 결산보고서)가 한 번에 지납니다.
