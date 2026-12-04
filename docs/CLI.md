# 열린영수증 CLI

명령줄에서 열린영수증을 쓰는 방법입니다. 영수증 수십 장을 한꺼번에 올리거나, 다른 도구와 스크립트에서 열린영수증을 부를 때 씁니다.

CLI는 **화면 없는 기기 하나**입니다. 웹 앱과 같은 규칙 코드(`lib/`)를 쓰고, 브라우저 저장소 대신 파일에 저장합니다. 그래서 같은 단체 공간에서 웹 앱과 섞어 쓸 수 있습니다. CLI가 올린 기록은 브라우저에 보이고, 브라우저에서 한 승인은 CLI에 들어옵니다.

## 실행

Node.js 22 이상이 필요합니다. 저장소에서 의존성을 설치한 뒤 실행합니다.

```bash
npm install
npm run cli -- --help            # 또는: node bin/open-receipt.mjs --help
npm link                         # 한 번 해 두면 어디서나 open-receipt 로 부를 수 있습니다
```

아래 예시는 `open-receipt`로 적습니다. `npm link`를 하지 않았으면 `npm run cli --`로 바꿔 읽으세요.

처음 실행할 때와 소스가 바뀐 뒤에는 `cli/`를 한 파일로 묶습니다(`dist-cli/`, 1초 안쪽).

## 따라 하기: 행사 영수증을 한꺼번에 올려 마감까지

```bash
# 1. 이 기기를 시작한다
open-receipt init --org "다온 나눔모임" --name "김총무" --project "자원봉사자 워크숍"

# 2. 단체 공간을 만들고 초대 링크를 함께 쓸 사람에게 보낸다
open-receipt group create

# 3. 영수증 폴더를 올린다. 에이전트가 한 장씩 읽어 초안으로 정리한다
open-receipt upload ./영수증 --memo "11월 워크숍 준비물과 다과" --mask 0,0.82,1,0.1

# 4. 초안을 확인하고 확정한다 (승인 대기가 된다)
open-receipt list --status draft
open-receipt confirm --all-drafts

# 5. 승인자가 자기 기기에서 승인한다 (웹 앱이든 CLI든)
open-receipt approve --all-pending

# 6. 마감 전 점검을 맡기고, 결산보고서를 보고, 사업을 마감한다
open-receipt close check
open-receipt report --csv 워크숍_지출내역.csv
open-receipt close

# 7. 후원자에게 보낼 읽기 전용 링크
open-receipt sponsor on
```

## 명령

| 명령 | 하는 일 |
| --- | --- |
| `init --org --name --project…` | 이 기기를 시작한다. 이미 시작했으면 적은 값만 고친다 |
| `group create [--password]` | 단체 공간을 만들고 초대 링크를 보여 준다. 암호를 주면 링크만으로는 열 수 없다 |
| `group join "<초대 링크>" --name [--role] [--password]` | 초대 링크로 참여한다. 참여 전에 링크와 암호를 확인하고, 없는 공간은 만들지 않는다. 이 기기의 기록은 지우지 않고 합친다 |
| `group status`, `group invite`, `group leave` | 연결과 서명한 기기 보기, 초대 링크 다시 보기, 이 기기의 연결 끊기 |
| `sync` | 단체 공간과 지금 맞춘다 |
| `upload <파일\|폴더>…` | 영수증 사진 여러 장을 에이전트에 맡겨 초안으로 저장한다 ([아래](#여러-장-올리기)) |
| `add --date --amount --item --payment …` | 에이전트 없이 지출 한 건을 직접 적는다. `--receipt <사진>` 또는 `--no-receipt --reason` |
| `list [--project] [--status] [--query]` | 기록 목록과 찾기 |
| `show <id>` | 기록 한 건: 확인할 항목, 서명 확인, 변경 이력 |
| `confirm <id>…` / `--all-drafts` | 올린 사람의 확정. 필수 정보가 비면 확정하지 않고 이유를 알린다 |
| `approve <id>…` / `--all-pending` | 승인. 단체 공간에서는 승인자만, 자기가 올린 지출은 다른 승인자가 |
| `return <id> --reason [--grounds]` | 사유를 적어 올린 사람에게 되돌린다. `--grounds`는 관련 공개 지침을 찾아 붙인다 |
| `delete <id> --yes` | 기록을 지운다. 단체 공간이면 다른 기기에서도 지워진다 |
| `share invite` | 초대 링크 |
| `share add-link --date --amount --item …` | 다른 결제자에게 보낼 지출 추가 링크. 열면 지출 추가 화면이 그 내용으로 채워진다 |
| `share report [--project \| --vendor] [--names] [--summary-only]` | 결산보고서를 주소에 담은 읽기 전용 링크 |
| `sponsor on [--names]`, `sponsor off`, `sponsor link` | 후원자용 보기 켜고 끄기, 링크 보기 |
| `close check [--project]` | 마감 점검 에이전트의 브리핑과 보완 요청 문안 |
| `close [--project] [--force]`, `reopen [--project]` | 사업 마감과 마감 풀기 |
| `report [--project] [--csv <파일>]` | 결산보고서와 변조 확인용 지문 |
| `backup export <파일>` | 기록과 원본 사진을 웹 앱이 읽는 백업 파일로 |

명령마다 `--help`에 옵션과 예시가 있습니다. id는 앞이나 뒤 몇 글자만 적어도 하나로 정해지면 찾습니다.

### 모든 명령에 쓰는 옵션

| 옵션 | 뜻 |
| --- | --- |
| `--space <이름>` | 이 기기 안의 공간. 기본은 `default`. 공간마다 기록, 설정, 단체 공간 연결이 따로다 |
| `--home <폴더>` | 저장 위치. 기본은 `~/.open-receipt`, 환경 변수 `OPEN_RECEIPT_HOME` |
| `--server <주소>` | 서버. 기본은 `https://open-receipt.org`, 환경 변수 `OPEN_RECEIPT_SERVER`. 직접 띄운 서버를 쓸 때 바꾼다 |
| `--json` | 표준 출력에 JSON만 낸다 ([아래](#json-출력과-종료-코드)) |
| `--no-sync` | 기록을 바꾼 뒤 단체 공간과 바로 맞추지 않는다. 나중에 `sync` |
| `--quiet` | 진행 안내를 줄인다 |

## 여러 장 올리기

`upload`는 웹 앱의 "영수증 여러 장 올리기"와 같은 방식입니다. 한 장마다 사진을 줄이고, 가린 사본을 만들고, 그 사본만 지출 에이전트에 보내, 돌아온 내용을 **초안**으로 저장합니다. 에이전트는 묻지 않고 끝까지 진행하며, 확정과 승인은 하지 못합니다.

```bash
open-receipt upload ./영수증                         # 폴더 바로 아래의 사진 전부
open-receipt upload ./영수증 --recursive             # 아래 폴더까지
open-receipt upload a.jpg b.jpg --payment personal --payer "김총무"
open-receipt upload ./영수증 --dry-run               # 올리지 않고 무엇을 올릴지만
```

**가리기.** AI에는 가린 사본만 갑니다. 이름이나 카드번호 전체가 보이는 영수증은 가릴 곳을 적어 주세요. 좌표는 사진의 왼쪽 위를 0,0으로 하는 0~1 사이 비율 `x,y,w,h`입니다.

- `--mask 0,0.82,1,0.1` : 올리는 모든 사진의 같은 자리(아래쪽 띠)를 가립니다. 여러 번 쓸 수 있습니다.
- `receipt.jpg.mask.json` : 사진 옆에 두면 그 사진에만 적용합니다. `[{"x":0,"y":0.82,"w":1,"h":0.1}]`
- 가림 상자가 하나도 없는 사진은 경고하고 올립니다(웹 앱도 가림 없이 올릴 수 있습니다). 어디를 가려야 할지 모르겠으면 웹 앱에서 한 장씩 눈으로 보며 가리세요.

**여러 장을 다룰 때 지키는 것.**

- 한 장이 끝날 때마다 기기에 저장합니다. 중간에 끊겨도 앞의 것은 남습니다.
- 올린 사진은 내용 지문으로 적어 둡니다. **같은 명령을 다시 실행하면 이미 올린 사진은 건너뜁니다.** 일부가 실패했거나 끊겼으면 그대로 다시 실행하세요. 다시 올리려면 `--force`.
- 한 장이 실패해도 나머지는 계속합니다. 실패한 사진의 원본은 기기에 남기지 않습니다.
- 한 번에 두 장씩 맡깁니다(`--concurrency`, 최대 4). 서버는 기기마다 10분에 80번까지 받습니다.
- 서버가 잠시 쉬라고 하면 그만큼 기다렸다 다시 합니다. `--max-wait`(기본 90초)보다 오래 쉬라고 하면 남은 사진은 건드리지 않고 멈춥니다(종료 코드 3). 그 시간이 지난 뒤 다시 실행하면 이어서 올립니다.
- 단체 공간에 이어져 있으면 30장마다, 그리고 끝에 한 번 맞춥니다.
- 같은 날짜와 금액의 기록이 이미 있으면 "중복 확인"으로 알립니다. `confirm --all-drafts`는 그런 초안을 남겨 두니 하나씩 확인해 주세요.
- 마감된 사업에는 올리지 않습니다.

## JSON 출력과 종료 코드

`--json`을 붙이면 표준 출력에는 JSON만 나옵니다. 진행 안내와 경고는 표준 오류로 갑니다.

- 한 건을 다루는 명령은 JSON 한 줄을 냅니다.
- 여러 건을 다루는 명령(`list`, `upload`, `confirm`, `approve`)은 **한 줄에 한 건**씩 내고, 마지막 줄에 `"summary": true`인 요약을 냅니다.

```bash
open-receipt upload ./영수증 --json | tee 결과.ndjson
```

```json
{"file":"./영수증/1.jpg","result":"uploaded","id":"e_mx8n916b_yx1cna","date":"2026-11-18","item":"워크숍 다과","amount":26400,"status":"draft","missing":[],"duplicateOf":[],"masks":1,"attempts":1}
{"file":"./영수증/2.jpg","result":"failed","reason":"에이전트가 작업을 마치지 못했습니다.","attempts":1}
{"file":"./영수증/서류.pdf","result":"unsupported","reason":"PDF는 아직 CLI로 올릴 수 없습니다. …"}
{"summary":true,"project":"자원봉사자 워크숍","uploaded":1,"skipped":0,"failed":1,"unsupported":1,"pending":0,"total":26400,"needFill":0,"duplicates":0,"halted":null,"sync":{"synced":true,"version":8}}
```

`upload`의 `result`는 `uploaded`(올림), `skipped`(이미 올림), `failed`(실패), `unsupported`(사진이 아님), `pending`(서버가 쉬라고 해서 남김) 가운데 하나입니다.

| 종료 코드 | 뜻 |
| --- | --- |
| 0 | 성공 |
| 1 | 일부 실패. 여러 건 가운데 못 한 것이 있거나, 초대 링크·암호가 맞지 않음 |
| 2 | 사용법 오류. 모르는 옵션, 빠진 값, 아직 시작하지 않은 공간 |
| 3 | 서버·네트워크. 바꾼 내용은 이 기기에 저장되어 있으니 나중에 `sync` |
| 4 | 잠금·권한으로 막힘. 마감된 사업, 승인자만 할 수 있는 일, 다른 CLI가 같은 공간을 쓰는 중 |

## 저장 위치와 보안

```
~/.open-receipt/<공간>/
  kv.json       기록, 설정, 단체 공간의 열쇠, 서명 원장과 이 기기의 서명 열쇠
  masked/       가린 사진
  originals/    원본 사진
  lock          같은 공간을 두 명령이 동시에 쓰지 못하게 하는 잠금
```

- **열쇠가 파일에 있습니다.** `kv.json`에는 단체 공간의 열쇠와 이 기기의 서명 열쇠가 암호화되지 않은 채 들어 있습니다. 폴더는 주인만 읽게(0700, 파일 0600) 만들지만, 그 계정으로 들어온 사람은 읽을 수 있습니다. 여럿이 쓰는 컴퓨터나 CI에서는 `--home`을 따로 두고, 끝나면 폴더를 지우세요.
- **원본은 기기에만.** 가리지 않은 원본은 `originals/`와, 단체 공간이면 구성원 열쇠로 암호화해 구성원에게만 갑니다. AI와 후원자에게는 가린 사본만 갑니다.
- **메모는 가려서.** `--memo`와 되돌리는 사유에 든 전화번호·주민번호·카드번호는 가린 뒤 에이전트에 보냅니다.
- **링크의 열쇠.** 초대 링크, 후원자용 링크, 공유 링크, 지출 추가 링크는 내용이나 열쇠를 주소의 `#` 뒤에 싣습니다. `#` 뒤는 서버로 가지 않지만, 셸 기록과 로그에는 남습니다. `--json` 출력을 파일로 남길 때 조심하세요.
- **암호.** `--password`는 명령줄에 적으므로 셸 기록에 남습니다. 꺼리면 그 명령만 기록에서 빼거나(` open-receipt …`처럼 앞에 공백), 웹 앱에서 참여하세요.

## 웹 앱과 섞어 쓰기

- 같은 초대 링크로 참여한 브라우저와 CLI는 같은 단체 공간의 기기입니다. 합치기, 삭제 기록, 마감, 서명 원장의 규칙이 같습니다.
- CLI는 화면을 열어 두는 기기가 아니라서 스스로 받지 않습니다. 기록을 바꾸는 명령이 끝날 때와 `sync`를 실행할 때 맞춥니다. 다른 사람의 변경을 보려면 먼저 `sync`를 실행하세요.
- 한 사람이 브라우저와 CLI를 함께 쓰면 서명 원장에는 기기 두 대로 보입니다. 자기가 올린 지출을 다른 기기에서 승인하면 "올린 사람과 이름이 같다"는 규칙에 걸립니다(이름으로 견줍니다).
- CLI의 `group join`은 참여 전에 링크와 암호를 확인하고, 서버에 없는 공간이면 만들지 않고 멈춥니다. 웹 앱의 암호 없는 초대는 아직 이 확인을 하지 않습니다.

## 안 되는 것

- **PDF 올리기.** PDF를 쪽마다 그림으로 바꾸는 일은 브라우저의 렌더러가 합니다. CLI는 PDF를 건너뛰고 알립니다. 웹 앱의 "영수증 여러 장 올리기"를 쓰세요.
- **아이폰의 HEIC 사진.** 사진을 다루는 모듈(sharp)의 기본 설치본이 HEIC를 읽지 못합니다. 그 사진만 실패로 알리니 JPG로 바꿔 올리세요(macOS: `sips -s format jpeg 사진.heic --out 사진.jpg`). JPG, PNG, WEBP, AVIF, GIF, TIFF는 읽습니다.
- **질문에 답하며 올리기.** `upload`는 묻지 않고 초안으로 저장합니다. 에이전트가 되묻는 한 장씩 올리기는 웹 앱에 있습니다. 빠진 칸은 웹 앱에서 채우거나, 값을 아는 지출은 `add`로 적으세요.
- **기록 고치기, 자료 붙이기·떼기, 같은 거래 합치기, 예산 정하기, 백업 가져오기.** 웹 앱에서 합니다.
- **에이전트 호출 비용.** `upload`, `close check`, `return --grounds`는 서버가 Liner를 부릅니다. 직접 띄운 서버라면 그 서버의 `LINER_API_KEY` 크레딧을 씁니다.

## 구조

| 파일 | 내용 |
| --- | --- |
| `bin/open-receipt.mjs` | 실행 파일. `cli/`를 esbuild로 묶어 `dist-cli/`에 두고 돌린다 |
| `cli/main.ts` | 명령 고르기, 저장소 열기, 종료 코드 |
| `cli/device.ts` | 화면 없는 기기. 웹 앱의 상태 모듈(`app/app/state/use-records`, `use-ledger`, `use-workspace`)과 같은 순서로 `lib/`를 부른다: 마감 잠금 → 변경 이력 → 시각 → 서명 → 저장, 그리고 동기화 |
| `cli/store.ts` | 파일 글 저장소와 사진 보관함, 잠금 |
| `cli/image.ts` | 사진 줄이기와 가리기 (sharp). 브라우저의 캔버스와 같은 규칙 |
| `cli/agent.ts` | AG-UI 에이전트 호출. 서버가 쉬라고 한 시간을 읽어 돌려준다 |
| `cli/commands/` | 명령. 문구와 출력은 여기서 정한다 |
| `tests/cli-*.test.ts`, `e2e/cli.spec.ts` | 단위 테스트, 그리고 브라우저와 함께 쓰는 흐름 테스트 (`npm run test:cli`) |
