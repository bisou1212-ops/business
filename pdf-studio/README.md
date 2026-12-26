# PDF Studio

Windows 10/11용 오프라인 PDF 편집 프로그램입니다. 파일을 외부로 보내지 않습니다.

## 기능 (0.6.0)

- **보기**: 여러 문서 탭, 썸네일, 연속 스크롤, 확대·축소, 문서 전체 검색(한글 포함)
- **페이지**: 회전, 삭제, 복제, 순서 변경(드래그), 빈 페이지, 다른 PDF·이미지 삽입(병합), 추출, 분할
- **기존 텍스트 편집**: 클릭한 문단이나 줄을 원래 글꼴·크기·색 그대로 수정. 문단은 자동으로 줄이 다시 나뉘고, 길이가 바뀌면 아래 글·표·그림·링크가 함께 내려가거나 올라오고, 넘치는 내용은 다음 쪽으로 넘어감(자리가 없으면 새 쪽 추가). 작은 속성 창에서 글꼴, 크기, 색, 굵기, 기울임, 자간, 정렬, 줄 간격, 문단 폭 변경
- **삽입**: 텍스트(한글·한자·영문 글꼴 내장), 이미지, 손글씨 서명
- **주석**: 형광펜, 밑줄, 취소선, 메모, 사각형, 타원, 선, 화살표, 펜. 표준 PDF 주석으로 저장됩니다.
- **인쇄**: 전체·현재·선택·범위 지정, A4·A3·Letter·원본 크기, 가로 페이지 자동 회전
- **보안**: 암호 문서 열기, 열기 암호 설정(AES-256), 편집 제한 문서의 잠금 존중
- **저장**: 원본을 기본 저장 위치로 쓰지 않음, 저장 전 재열기 검사, 임시 파일을 거친 원자적 교체
- 실행 취소/다시 실행, 라이트/다크 테마, 한국어/영어

아직 안 되는 것은 [알려진 제한](docs/08_TECH_REVIEW.md#알려진-제한)에 정리했습니다.

## 개발 환경 (Windows)

Node.js 22 이상, [Rust](https://rustup.rs), Visual Studio Build Tools의 "C++를 사용한 데스크톱 개발"이 필요합니다.
WebView2 런타임은 Windows 11에 들어 있고, 없으면 설치 프로그램이 내려받습니다.

```bash
npm install
npm run tauri dev
```

설치 파일은 `src-tauri/target/release/bundle/nsis/`에 만들어집니다.

```bash
npm run tauri build
```

| 명령 | 내용 |
|---|---|
| `npm run dev` | 브라우저에서 UI만 실행 |
| `npm test` | 저장 엔진 등 단위 테스트 |
| `npm run build && npm run e2e` | 화면 흐름 테스트 (처음 한 번 `npx playwright install chromium`) |
| `cargo test` (`src-tauri`) | 파일 저장 테스트 |
| `npm run build:single` | 설치 없이 여는 HTML 한 파일 (`dist-single/index.html`) |
| `node scripts/licenses.mjs` | 라이선스 고지 갱신. 의존성을 바꾸면 실행 |

## 문서

[아키텍처](docs/04_ARCHITECTURE.md) · [로드맵](docs/05_DEVELOPMENT_ROADMAP.md) · [기술 검토와 제한](docs/08_TECH_REVIEW.md) · [라이선스](docs/07_LICENSE.md)
