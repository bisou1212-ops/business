# TPC 산업·장비 기술영업 아카데미 — 프로젝트 가이드

산업 → 공정 → 장비 → 부품 → TPC 적용 → 고객·영업으로 이어지는 기술영업 학습 사이트입니다.
원래 하나의 HTML 파일(`TPC_기술영업_아카데미_오프라인.html`, 약 8MB)에 목차·모듈 71개·폰트가 모두 들어 있던 것을
고치기 쉽도록 폴더 구조로 나눴습니다. 화면과 동작은 원본과 같습니다.

- 기준일: 2026-12-16
- 모듈: 71개 (STEP 0 전체 지도 1, STEP 1~10 산업 과정 67, STEP 11 공통기술 핸드북 2, 부록 본사 요청 1)

## 리디자인 문서

| 문서 | 내용 |
|---|---|
| [ANALYSIS](ANALYSIS.md) | 현재 구조 전수 분석, 기능 목록, 문제점, 보존 체크리스트와 기준선 지문 |
| [IA_STRUCTURE](IA_STRUCTURE.md) | 사이트 지도, 주소 체계, 화면별 와이어프레임, 기존 기능 연결표 |
| [DESIGN_SYSTEM](DESIGN_SYSTEM.md) | 색·글꼴·간격 토큰, 컴포넌트, 데이터 시각화, 모듈 테마 브리지 |
| [DEVELOPMENT_PLAN](DEVELOPMENT_PLAN.md) | 0–11단계 개발 순서, 합격 기준, 일정, 위험, 결정 사항 |

## 여는 방법

| 방법 | 설명 |
|---|---|
| 파일 바로 열기 | `index.html`을 더블클릭. Chrome·Edge에서 그대로 동작합니다. |
| 로컬 서버 (권장) | `TPC-ACADEMY` 폴더에서 `python3 -m http.server 8000` 실행 후 `http://localhost:8000` 접속 |

로컬 서버로 열면 모듈 화면 안에서도 Alt+← / Alt+→ 이동이 됩니다(파일로 열면 목차·상단 바에 포커스가 있을 때만).
Firefox에서 파일로 열면 모듈 안의 웹폰트가 막힐 수 있어(상위 폴더 접근 제한) 시스템 글꼴로 보입니다. 서버로 열면 문제없습니다.

주소 끝에 `#M5`처럼 모듈 코드를 붙이면 해당 모듈이 바로 열립니다.

## 폴더 구조

```
TPC-ACADEMY/
├── index.html              화면 골격 (목차, 상단 바, 홈, 모듈 iframe)
├── assets/
│   ├── images/             이미지 (현재 비어 있음)
│   ├── icons/              아이콘 (현재 비어 있음)
│   └── fonts/
│       └── PretendardTPC.woff2   본문 글꼴 (원본에 내장돼 있던 것을 꺼낸 파일)
├── css/
│   ├── design-system.css   @font-face, 색·크기 토큰, STEP별 색, 기본 요소
│   ├── layout.css          aside(목차) + main(본문) 격자 골격
│   ├── components.css      검색창, 목차 항목, 버튼, 홈 화면 블록
│   └── responsive.css      860px 이하 화면(모바일 목차 등)
├── js/
│   ├── app.js              시작점: 현재 모듈 상태, 화면 전환, 홈 화면, #주소 연동
│   ├── navigation.js       목차 그리기, 이전/다음 버튼, 모바일 메뉴, Alt+←/→
│   ├── search.js           목차 검색(코드·제목·단계 이름)
│   └── modules.js          모듈 HTML 경로, iframe 불러오기, 새 탭 열기
├── data/
│   ├── curriculum.js       목차 데이터 (단계·모듈 코드·제목·원본 URL)
│   └── modules/            모듈 본문 71개 (<코드>.html, 각각 단독으로도 열림)
└── docs/
    └── PROJECT_GUIDE.md    이 문서
```

요청하신 구조에 `data/modules/` 한 폴더를 더했습니다. 원본은 모듈 본문을 base64 문자열로 품고 있었는데,
이를 그대로 JS에 두면 7.8MB짜리 읽을 수 없는 파일이 되므로 모듈마다 일반 HTML 파일로 풀어 두었습니다.

## 스크립트 구조

`index.html`이 아래 순서로 불러옵니다. 파일로 바로 열어도 동작하도록 ES 모듈(`import`)이 아닌 일반 스크립트이며,
모든 기능은 전역 객체 `window.TPC` 아래에 있습니다.

1. `data/curriculum.js` → `TPC.curriculum` (`updated`, `stats`, `groups`)
2. `js/modules.js` → `TPC.modules` (`path`, `load`, `unload`, `openInNewTab`)
3. `js/search.js` → `TPC.search` (`normalize`, `matches`, `bind`)
4. `js/navigation.js` → `TPC.navigation` (`render`, `updateButtons`, `toggleMenu`, `keyHandler` …)
5. `js/app.js` → 위 기능을 묶어 화면을 시작

## 자주 하는 작업

### 모듈 추가·수정
1. `data/modules/<코드>.html`에 모듈 HTML을 둡니다.
   본문 글꼴을 쓰려면 `<head>`에 다음을 넣습니다(기존 모듈은 이미 들어 있음).
   ```html
   <style id="tpc-font">@font-face{font-family:"Pretendard TPC";src:url("../../assets/fonts/PretendardTPC.woff2") format("woff2");font-weight:45 920;font-display:swap}</style>
   ```
2. `data/curriculum.js`의 해당 단계 `items`에 `{ "code": "...", "title": "...", "url": "..." }`를 추가합니다.
   배열 순서가 곧 목차 순서이자 이전/다음 순서입니다.

### 단계(STEP) 추가
`data/curriculum.js`에 그룹을 추가하고 `key`(예: `step-12`)를 정한 뒤,
`css/design-system.css`에 같은 이름의 색 변수(`--step-12`)를 밝은 화면·어두운 화면 두 곳에 넣습니다.

### 기준일·본사 요청 건수 변경
`data/curriculum.js`의 `updated`, `stats.hqRequests`를 고치고, `index.html` 왼쪽 위 `오프라인판 · 기준일` 문구도 맞춥니다.

### 색·글꼴 변경
`css/design-system.css`의 변수만 고칩니다. 다른 CSS 파일에는 색 값을 직접 쓰지 않습니다.
모듈 본문(data/modules)은 각자 자체 스타일을 갖고 있어 이 파일의 영향을 받지 않습니다.

## 개선 후보 (확인된 것)

- **검색 범위**: 검색창 안내 문구는 "디개싱"을 예로 들지만, 검색은 모듈 코드·제목·단계 이름만 봅니다. "디개싱"은 어떤 제목에도 없어 결과가 0건입니다(원본도 같음). 모듈 본문 키워드 색인을 `data/`에 만들면 해결됩니다.
- **모듈 간 공통 스타일**: 71개 모듈이 각자 CSS를 통째로 갖고 있습니다. 공통 부분을 `css/`로 뽑으면 용량과 수정 비용이 줄어듭니다.
- **홈 화면 수치**: "산업 과정 10개 완료", "공통기술 핸드북 2"는 계산값·고정값이 섞여 있습니다(`js/app.js` `renderHome`).
- **원본 링크**: 각 모듈의 `url`은 claude.ai 아티팩트 주소로, 로그인한 사용자만 열립니다.
