# RSS Bridge CF

## RSS 구독

[뉴스·오피니언·정책연구·판결 통합 RSS](https://rss-bridge-cf.kangdongouk.workers.dev/api/feed/all)

위 주소 하나를 RSS 리더에 추가하면 다모앙 새로운 소식과 경향신문·동아일보·조선일보·중앙일보·한겨레 오피니언과 아래 세 출처를 함께 받아볼 수 있습니다. 통합 피드와 개별 피드는 각각 최신 50건까지 제공합니다. 연구 보고서와 판결은 등록일이나 선고일이 오래되면 통합 피드에 표시되지 않을 수 있습니다.

| 개별 구독                                                                                   | 수집 범위                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [국회입법조사처 정책연구 용역](https://rss-bridge-cf.kangdongouk.workers.dev/api/feed/nars) | [열린국회정보](https://open.assembly.go.kr/portal/data/service/selectServicePage.do/OUK015001119KD17086)의 최신 5건을 확인합니다. 원문 PDF로 연결하며, API 등록일은 입법조사처 발행일과 다를 수 있습니다. |
| [헌법재판소 선고사건](https://rss-bridge-cf.kangdongouk.workers.dev/api/feed/ccourt)        | 가장 최근에 선고가 있었던 달의 사건을 확인합니다. 사건번호별로 전자헌법재판센터에 연결합니다.                                                                                                             |
| [대법원 주요판결 일반행정](https://rss-bridge-cf.kangdongouk.workers.dev/api/feed/scourt)   | 법원도서관에서 사건분류가 일반행정인 대법원 주요판결을 선고일순으로 30건 확인합니다.                                                                                                                      |

기존 신문 전용 구독 주소인 `/api/feed`에는 신문 오피니언만 표시됩니다.

Cloudflare Worker가 매시 정각에 수집을 시작하고 D1에 저장합니다. 다모앙은 게시판 JSON에서 공지와 삭제 글을 제외하고 본문을 일반 텍스트로 저장합니다. 본문이 없는 글은 한 번에 최대 12건까지, 동시에 3건씩 요청합니다. 목록을 읽지 못하면 [다모앙 공식 RSS](https://damoang.net/rss/new)에서 제목과 링크를 가져옵니다. 수집에 실패해도 저장된 글은 유지됩니다.

기존 Worker 구독자는 RSS 리더에서 주소의 `https://` 바로 뒤에 있는 `opinion-parser`만 `rss-bridge-cf`로 바꾸세요. 신문별 구독을 유지하려면 `/api/feed/khan` 같은 경로는 그대로 두세요. Gist 구독자는 위 통합 주소를 등록하세요.

신문 웹앱 운영을 종료했습니다. [기본 주소](https://rss-bridge-cf.kangdongouk.workers.dev/)로 접속하면 통합 RSS로 연결됩니다.

## 수집 사이트 추가 방법

1. 공개 목록의 수집 허용 범위와 이용 조건을 확인합니다. 제목, 원문 고유 주소, 발행 시각을 확인할 수 있는 목록을 사용합니다.
2. `src/feeds.ts`에 구독 주소의 마지막 경로와 저장할 출처명을 등록합니다. `all`은 통합 피드 전용입니다.
3. `src/scrapers/`에 요청 횟수와 시간을 제한하는 수집기를 추가합니다. 발행 시각은 한국 표준시로 변환하고 원문 주소로 중복을 제거합니다.
4. 신문은 `src/scrapers/index.ts`에 등록합니다. 목록만 읽으면 되는 다른 사이트는 `src/scrapers/public.ts`의 `getPublicScrapers`에 등록합니다. 다모앙처럼 본문을 따로 요청해야 하는 사이트는 `src/cron/handler.ts`에 수집 작업을 추가합니다. 신문이 아닌 출처는 `src/feeds.ts`의 `feedSources`에만 등록해야 기존 신문 전용 피드에 섞이지 않습니다.
5. `test/`에 중복, 날짜, 부분 실패, XML 출력 검사를 추가합니다. `bun run typecheck`, `bun run lint`, `bun run test`를 실행하고 통합 RSS에 새 출처가 포함되는지 확인합니다.
