# TPC 산업·장비 기술영업 아카데미 — 프로젝트 가이드

산업 → 공정 → 장비 → 부품 → TPC 적용 → 고객·영업으로 이어지는 기술영업 학습 사이트입니다.
원래 하나의 HTML 파일(`TPC_기술영업_아카데미_오프라인.html`, 약 8MB)에 목차·모듈 71개·폰트가 모두 들어 있던 것을
폴더 구조로 나눈 뒤, 리디자인 문서(아래 표)에 따라 새 화면으로 다시 만들었습니다.
목차 데이터, 원본 URL, 모듈 본문 71개, 본사 요청 목록은 원본 그대로입니다(검증: 아래 「검증」).

- 기준일: 2026-12-16
- 모듈: 71개 (STEP 0 전체 지도 1, STEP 1~10 산업 과정 67, STEP 11 공통기술 핸드북 2, 부록 본사 요청 1)

## 리디자인 문서

| 문서 | 내용 |
|---|---|
| [ANALYSIS](ANALYSIS.md) | 현재 구조 전수 분석, 기능 목록, 문제점, 보존 체크리스트와 기준선 지문 |
| [IA_STRUCTURE](IA_STRUCTURE.md) | 사이트 지도, 주소 체계, 화면별 와이어프레임, 기존 기능 연결표 |
| [DESIGN_SYSTEM](DESIGN_SYSTEM.md) | 색·글꼴·간격 토큰, 컴포넌트, 데이터 시각화, 모듈 테마 브리지 |
| [DEVELOPMENT_PLAN](DEVELOPMENT_PLAN.md) | 0–11단계 개발 순서, 합격 기준, 일정, 위험, 결정 사항 |
| [DESIGN_REVIEW](DESIGN_REVIEW.md) | 4개 화면 폭 검수 결과, 항목별 평가, 고친 것, 남은 과제 |

## 여는 방법

| 방법 | 설명 |
|---|---|
| 한 파일 배포판 | `dist/TPC_기술영업_아카데미_오프라인.html` 하나만 복사해 더블클릭. 인터넷 없이 모든 기능이 동작합니다(약 7MB). 전달·배포용 |
| 파일 바로 열기 | 폴더째 두고 `index.html`을 더블클릭. Chrome·Edge에서 인터넷 없이 모든 기능이 동작합니다. 수정·개발용 |
| 로컬 서버 | `TPC-ACADEMY` 폴더에서 `python3 -m http.server 8000` 실행 후 `http://localhost:8000` 접속 |

Firefox에서 파일로 열면 모듈 안의 웹폰트가 막힐 수 있어(상위 폴더 접근 제한) 시스템 글꼴로 보입니다. 서버로 열면 문제없습니다.

## 화면과 주소

| 주소 | 화면 |
|---|---|
| `#/` | 홈: 히어로, 산업 과정 색인(10개), 아카데미 소개, 주요 기술 콘텐츠, 장비 해부 바로가기, 과정 규모 그래프, 전체 모듈 |
| `#/industry/<id>?sec=<섹션>` | 산업 과정 (id: semi, disp, batt, pcb, fa, auto, logi, mach, food, ener). 8개 섹션: 산업 소개 · 산업 구조 · 주요 제조공정 · 주요 장비 · 자동화 구성 · TPC 적용 제품 · 경쟁사 대체 전략 · 관련 학습 모듈 |
| `#/common` | 공통기술 (핸드북 H1·H2, 산업별 공통기술 비중) |
| `#/modules?step=&role=&q=&seen=` | 전체 모듈 목록과 필터 (필터 상태가 주소에 남음) |
| `#/search?q=` | 검색 결과 (모듈 제목 + 본문 섹션·용어) |
| `#M5`, `#M5/eq3` | 모듈 화면. 원본 주소 `#M5` 그대로 동작, `/섹션id`를 붙이면 해당 섹션으로 |

단축키: `/` 또는 `Ctrl+K` 검색, `Alt+←/→` 이전·다음 모듈(원본과 같은 NAV 순서), 모듈 화면에서 `F` 전체 화면, `Esc` 메뉴·검색 닫기.

## 폴더 구조

```
TPC-ACADEMY/
├── index.html              화면 골격 (헤더, 검색 패널, 사이드바, 본문 자리, 푸터)
├── assets/
│   ├── images/hero-automation.svg   홈 히어로 도면 (tools/draw-hero.py로 생성)
│   ├── icons/favicon.svg
│   └── fonts/PretendardTPC.woff2    본문 글꼴
├── css/
│   ├── design-system.css   색·글자·간격 토큰(밝은/어두운), 기본 요소
│   ├── layout.css          헤더, 사이드바 격자, 푸터, 모듈 뷰어 골격
│   ├── components.css      버튼, 칩, 표, 사이드바 내부, 검색 패널 등 재사용 UI
│   ├── pages.css           홈·산업·공통기술·목록·검색·모듈 화면 전용
│   ├── dataviz.css         그래프 (막대, 점, 난이도 막대, 매트릭스)
│   ├── responsive.css      1279 / 1023 / 639px 이하, 인쇄
│   └── module-theme.css    모듈 iframe 안에 적용되는 색 덮어쓰기 (테마 브리지)
├── js/
│   ├── dom.js  icons.js  store.js  router.js     기반: 템플릿, 아이콘, 저장소, 주소
│   ├── data.js             데이터 조회 (목록, 산업, 학습 단계, 본사 요청, 통계)
│   ├── search.js           검색 규칙 (원본 규칙 + 본문 색인)
│   ├── modules.js          모듈 iframe 불러오기, 섹션 이동, 새 탭
│   ├── module-bridge.js    모듈 안에서 실행: 섹션 위치 보고, 링크·단축키 전달, 테마 받기
│   ├── charts.js  components.js                  그래프, 재사용 UI 조각
│   ├── navigation.js       헤더 메뉴·메가 메뉴, 사이드바(접기·펼치기·필터·레일), 모바일 서랍, 테마
│   ├── search-panel.js     헤더 검색 패널
│   ├── pages/              home, industry, common, catalog, search, module
│   └── app.js              시작점: 주소에 따라 화면 전환, 단축키, 스크롤 효과
├── data/
│   ├── curriculum.js       목차 데이터 (원본 NAV, 읽기 전용)
│   ├── modules/            모듈 본문 71개 (<코드>.html)
│   ├── industries.js       산업 과정 데이터  ┐
│   ├── module-meta.js      모듈 요약·목차·본사 요청 │ tools/build-data.py 가 생성
│   └── search-index.js     본문 검색 색인       ┘ (직접 고치지 않음)
├── tools/                  아래 「도구」
└── docs/
```

## 스크립트 구조

파일로 바로 열어도 동작하도록 ES 모듈이 아닌 일반 스크립트이며, 모든 기능은 전역 객체 `window.TPC` 아래에 있습니다.
`index.html`의 불러오는 순서: 데이터 4개 → `dom, icons, store, router, data, search, modules, charts, components, navigation, search-panel` → `pages/*` → `app.js`.
각 화면은 `TPC.router.add(이름, 그리기함수)`로 등록되고, `app.js`가 주소를 보고 해당 화면을 그립니다.

모듈은 `<iframe>`으로 열리며, 셸과 모듈은 `postMessage`로만 대화합니다.
모듈 파일에 더한 것은 `</head>` 앞의 한 줄(`<!--tpc-bridge-->…<!--/tpc-bridge-->`)뿐이고, `python3 tools/apply-module-bridge.py --remove`로 원본과 똑같이 되돌릴 수 있습니다.

## 도구

| 명령 | 하는 일 |
|---|---|
| `python3 tools/build-data.py` | 모듈 본문에서 산업 데이터·모듈 요약·검색 색인을 다시 만듦. 모듈을 고친 뒤 실행 |
| `python3 tools/verify-data.py [--original 원본.html]` | NAV·URL·모듈 본문·본사 요청이 기준선과 같은지 확인. 원본 파일을 주면 원본과 직접 비교 |
| `node tools/smoke-test.js [--base http://localhost:8000/] [--original 원본.html]` | 실제 브라우저로 전체 기능 74개 항목 검사 (Playwright 필요). `--base`가 없으면 파일로 열어 검사 |
| `python3 tools/build-offline.py` | 폴더판을 한 파일 배포판(`dist/`)으로 묶음. 내용을 고친 뒤 다시 실행 |
| `node tools/smoke-offline.js` | 한 파일 배포판을 인터넷을 막고 열어 19개 항목 검사 |
| `python3 tools/apply-module-bridge.py [--remove]` | 모듈에 브리지 한 줄 넣기·빼기 |
| `python3 tools/draw-hero.py` | 홈 히어로 도면 SVG 다시 그리기 |

## 자주 하는 작업

### 모듈 추가·수정
1. `data/modules/<코드>.html`에 모듈 HTML을 두고 `python3 tools/apply-module-bridge.py`를 실행합니다.
2. `data/curriculum.js`의 해당 단계 `items`에 `{ "code": "...", "title": "...", "url": "..." }`를 추가합니다. 배열 순서가 곧 목차 순서이자 이전/다음 순서입니다.
3. 산업 과정 모듈이면 `tools/build-data.py`의 `ROLES`에 학습 단계를 지정하고 실행합니다(빠지면 오류로 알려 줍니다).
4. `python3 tools/verify-data.py`는 기준선 지문이 바뀌었다고 실패합니다. 의도한 변경이면 지문을 새로 기록합니다.

### 기준일·본사 요청 변경
`data/curriculum.js`의 `updated`를 고치면 홈과 푸터에 반영됩니다. 본사 요청 목록은 `data/modules/HQ.html`에서 고치고 `build-data.py`를 실행합니다.

### 색·글꼴 변경
`css/design-system.css`의 변수만 고칩니다. 모듈 안의 색은 `css/module-theme.css`에서 맞춥니다.
TPC 오렌지(`--orange-500` `#E8711A`)는 공식 색값 확인 전 제안값입니다.

## 확인이 필요한 내용

- **학습 단계 분류** (`build-data.py`의 `ROLES`): 모듈 제목을 보고 정한 초안입니다. 전체 모듈 화면의 "학습 단계" 필터와 산업 페이지 학습 경로에 쓰입니다.
- **홈 문구**: 히어로 제목, 소개 제목·항목, 산업→장비→영업 연결 설명은 새로 쓴 초안입니다. `js/pages/home.js`에 있습니다.
- **원본 링크**: 각 모듈의 `url`은 claude.ai 아티팩트 주소로, 로그인한 사용자만 열립니다. 사이트 안 이동은 이 주소를 로컬 모듈로 바꿔 열어 오프라인에서도 끊기지 않습니다.
