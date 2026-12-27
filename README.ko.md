# EntityAPI 예제

[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md)

[EntityAPI](https://entityapi.keepoz.app/ko/) 연동 예제 코드입니다. 한국어·일본어·영어로 적힌 회사 이름을 보내면 확인되는 범위에서 공식 등록번호, 정식 이름, LEI, 종목코드를 돌려줍니다. 사용 설명서는 [https://entityapi.keepoz.app/ko/docs/](https://entityapi.keepoz.app/ko/docs/)에 있습니다.

## 키 받기

[내 계정](https://entityapi.keepoz.app/ko/account/) 화면에서 Keepoz 계정으로 로그인하고 키를 만듭니다. 키는 한 번만 보입니다. 코드에 적지 말고 환경 변수나 비밀값 저장소에 보관합니다.

## 빠른 시작

```sh
export ENTITYAPI_KEY=eap_example_not_a_real_key   # 가짜 값입니다. 받은 키를 넣습니다

curl "https://entityapi.keepoz.app/v1/company/enrich" \
  -H "X-API-Key: $ENTITYAPI_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"トヨタ自動車","country_hint":"JP"}'
```

저장소 폴더에서 예제를 실행합니다.

```sh
sh curl/enrich.sh
sh curl/lookup.sh domain samsung.com
node node/example.mjs "삼성전자" "Sony"
python3 python/entityapi.py "삼성전자" "Sony"
node tools/fill-csv.mjs examples/companies.csv
```

예제는 키를 `ENTITYAPI_KEY`에서 읽습니다(시트 함수는 스크립트 속성에서 읽습니다). `ENTITYAPI_BASE`로 기본 주소를 바꿀 수 있습니다. Node와 Python 클라이언트는 http를 로컬 주소에서만 받습니다. Node 예제는 Node 22 이상, Python 클라이언트는 Python 3.8 이상이 필요합니다. 설치할 패키지는 없습니다.

## 예제 목록

| 경로 | 내용 |
| --- | --- |
| `curl/` | enrich, batch-enrich, search, 번호·도메인 lookup |
| `node/entityapi.mjs`, `node/example.mjs` | 시간 제한과 429 처리가 있는 Node 클라이언트와 사용 예 |
| `python/entityapi.py` | 표준 라이브러리만 쓰는 Python 클라이언트 |
| `tools/fill-csv.mjs` | 회사 이름 CSV를 채우는 명령줄 도구 |
| `sheets/Code.gs` | Google 스프레드시트 사용자 정의 함수 |
| `openapi.json` | API 명세(OpenAPI 3.1) |
| `test/` | `node --test`로 실행하는 테스트. 키와 네트워크가 필요 없습니다 |

## CSV 채우기

```sh
node tools/fill-csv.mjs input.csv --name-column name --country JP -o output.csv
```

- 입력은 머리글 줄이 있는 UTF-8 CSV입니다. 이름 열은 `name`, `company`, `company_name`, `회사명`, `会社名`이며, 다른 이름이면 `--name-column`으로 지정합니다.
- 결과는 새 파일(기본 `<입력>.enriched.csv`)에 씁니다. 입력 파일에는 쓰지 않습니다. 빈 줄은 빠집니다.
- 추가되는 열은 `entityapi_`로 시작합니다. state, decision, reason, matched_on, confidence, ambiguous, 영어·한국어·일본어 이름, 법인번호·법인등록번호·사업자등록번호, LEI, ticker, country, status, invoice_number, invoice_status, invoice_as_of, sent_with, country_hint입니다.
- `invoice_` 열은 일본 적격청구서(인보이스) 등록 상태입니다(법인만). `invoice_as_of` 날짜 기준으로 `registered`(등록), `cancelled`(취소), `expired`(실효), `not_listed`(등록 없음) 중 하나입니다. 일본 국세청 자료를 가공한 것이며 공식 확인은 아닙니다. 일본 회사가 아니면 비어 있습니다.
- `entityapi_state`는 `matched`, `not_matched`, `unchecked`, `pending`, `no_name`, `name_too_long`(200자 초과) 중 하나입니다.
- 한 요청에 이름을 100개까지 보냅니다. 여러 번 나오는 이름은 한 번만 보냅니다.
- `--address-column`, `--website-column`, `--number-column`, `--country-column`을 쓰면 그 열을 이름과 함께 보냅니다. 이름이 같은 회사가 여럿일 때는 주소가 가장 도움이 됩니다. 너무 긴 값이나 두 글자 코드가 아닌 나라는 빼고 이름만 보냅니다. 이름이 같아도 값이 다른 행은 따로 보내고 따로 셉니다.
- 한도나 요청 실패로 멈추면 끝난 행은 저장되고 종료 코드는 2입니다. 같은 명령을 다시 실행하면 이어서 합니다. `--max-wait 3600`을 주면 시간 한도가 풀릴 때까지 기다립니다.
- 남은 한도보다 많은 이름을 담은 요청은 전체가 거절됩니다. `--batch-size`로 줄여 보냅니다.
- `=`, `+`, `-`, `@`, 탭, 캐리지 리턴(전각 문자 포함)으로 시작하는 칸에는 앞에 `'`를 붙여 스프레드시트가 수식으로 실행하지 않게 합니다.
- 번호 열은 텍스트로 가져옵니다. 그러지 않으면 긴 번호가 바뀌거나 앞자리 0이 사라질 수 있습니다.

## Google 스프레드시트

1. 시트에서 확장 프로그램 > Apps Script를 열고 `sheets/Code.gs`를 붙여 넣습니다.
2. 프로젝트 설정 > 스크립트 속성에 `ENTITYAPI_KEY`를 추가합니다.
3. 오른쪽 열이 비어 있는 칸에 `=ENTITY_MATCH(A2:A101)` 또는 `=ENTITY_MATCH(A2:A101, "JP")`를 입력합니다.

열 순서는 판정, 영어·한국어·일본어 이름, 회사 번호, LEI, 종목코드, confidence, ambiguous입니다. 확인을 끝내지 못한 답은 판정이 `unchecked`이며, 나중에 다시 실행합니다. 결과는 최대 6시간 캐시합니다. 시트가 나중에 함수를 다시 실행하면 캐시에 없는 이름은 다시 세므로, 결과가 나오면 값으로 붙여 넣습니다. 시트를 편집할 수 있는 사람은 스크립트를 열어 키를 볼 수 있습니다.

## 한도

지금은 전부 무료입니다.

| 지금 한도 |  |
| --- | --- |
| 1분에 요청 수, 계정마다 | 60 |
| 1시간에 이름 수, 계정마다 | 1,000 |
| 하루에 이름 수, 계정마다 | 1,000 |
| 하루에 이름 수, 모든 계정 합쳐서 | 40,000 |

묶음 요청은 담긴 이름 수만큼 셉니다. 한도는 사용량에 따라 바뀔 수 있습니다. 시간 한도는 매시 정각에, 하루 한도는 UTC 자정에 다시 채워집니다. 전체 사용자가 함께 쓰는 하루 상한이 있어, 내 한도가 남아 있어도 429가 올 수 있습니다. 상한의 마지막 4분의 1에서는 이번 요청까지 합친 그날 사용량이 100개 이하일 때만 받습니다. 상한이 찬 뒤에도 그날 처음 10개 이름은 전체가 60,000개가 될 때까지 찾을 수 있습니다. 접속 주소(IP) 하나에서는 키와 관계없이 1분에 300번쯤까지 요청할 수 있습니다.

## 오류 처리

오류는 `{"detail": "..."}` 모양의 JSON이며 내용은 영어입니다.

| 코드 | 뜻 |
| --- | --- |
| 400 | 값이 잘못되었습니다(이름 100개 초과 등) |
| 401 | 키를 보내지 않았습니다 |
| 403 | 키가 틀렸거나 지워졌거나 바뀌었습니다. 또는 계정이 정지되었습니다 |
| 413 | 본문이 200KB를 넘습니다 |
| 422 | 필수 항목이 없거나 너무 길거나 형식이 틀렸습니다 |
| 429 | 한도에 닿았습니다. `Retry-After`의 초만큼 기다립니다 |
| 503 | 일시적으로 사용할 수 없습니다. 나중에 다시 시도합니다 |

Node와 Python 클라이언트는 429와 503에서 `Retry-After`가 60초 이하면 기다렸다가 최대 3번 다시 시도합니다. 하루 한도처럼 더 긴 대기는 남은 초를 담은 오류로 알립니다. 시간 초과 뒤에는 다시 시도하지 않습니다.

회사를 찾지 못한 것은 오류가 아닙니다. 200과 `matched: false`가 옵니다. 묶음 요청에서는 `succeeded`와 `failed`로 개수를 셉니다.

## 결과를 쓰기 전에 확인할 것

매칭 결과는 점수가 붙은 제안이며 보증이 아닙니다. 답마다 `decision`이 있습니다. `accept`는 그대로 써도 되는 답, `review`는 사람이 확인할 답, `reject`는 맞는 회사가 없다는 뜻입니다. `reason`은 그 이유로, `exact_name`, `address`, `name_number_conflict` 등이 있습니다. CSV 도구와 시트 함수는 API가 준 판정을 그대로 보여 줍니다. 신용, 법률, 신원 확인, 제재 대상 판단의 유일한 근거로 쓰지 않습니다.

## 데이터 출처

[데이터 출처](https://entityapi.keepoz.app/ko/#sources), [데이터 정책](https://entityapi.keepoz.app/ko/data/), `GET /v1/sources`를 봅니다. EntityAPI는 공개 데이터를 합치고 가공하며, 출처 기관이 이를 보증하지 않습니다. 데이터를 다른 사람에게 넘길 때는 원래 출처와 가공한 데이터임을 밝힙니다.

## 라이선스

[MIT 라이선스](LICENSE)는 이 저장소의 예제 코드에만 적용합니다. API가 돌려주는 데이터에는 적용되지 않으며, 출처마다 이용 조건이 따로 있습니다.
