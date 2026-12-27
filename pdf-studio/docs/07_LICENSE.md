# 라이선스 검토 기록

2026-12-26, 설치된 패키지의 라이선스 파일로 확인. 배포물 전체의 고지는 `THIRD_PARTY_NOTICES.txt`이며 설치 파일에 포함된다.

| 구성 요소 | 버전 | 라이선스 |
|---|---|---|
| Tauri | 2.x (`Cargo.lock`) | MIT / Apache-2.0 |
| React | 19.3.1 | MIT |
| PDF.js | 6.5.438 | Apache-2.0 (내장 글꼴·디코더는 개별 고지) |
| pdf-lib | 1.17.1 | MIT |
| qpdf (`@neslinesli93/qpdf-wasm`) | qpdf 12.2.0 / 0.3.1 | Apache-2.0 / ISC |
| Tesseract (`tesseract.js-core`) | 7.0.0 | Apache-2.0 (Leptonica는 BSD-2-Clause) |
| Tesseract 한국어·영어 학습 데이터 (`@tesseract.js-data`, best_int) | 1.0.0 | 데이터 Apache-2.0, 패키지 MIT |
| 투명 글꼴 (Tesseract `pdf.ttf`) | - | Apache-2.0 |
| HarfBuzz (`harfbuzzjs`) | 1.6.4 | MIT |
| fontdb (설치된 글꼴 찾기) | 0.23 | MIT |
| zustand, fflate | 5.1.1, 0.8.4 | MIT |
| lucide-react | 1.96.0 | ISC |
| Noto Sans KR | 고정 굵기 2종으로 변환 | OFL-1.1 |
| 나눔명조 | 원본 그대로 | OFL-1.1 |

개발에만 쓰는 도구: TypeScript, Vite, Tailwind CSS, Vitest, Playwright.

- AGPL·GPL 구성 요소는 없다. PyMuPDF와 Ghostscript는 쓰지 않는다.
- 일부 Rust 의존성이 MPL-2.0이다. 수정하지 않고 쓰므로 고지로 충분하며, 해당 소스를 고치면 그 파일은 공개해야 한다.
