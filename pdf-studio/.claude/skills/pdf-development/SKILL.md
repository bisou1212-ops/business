---
name: pdf-development
description: PDF 렌더링, 페이지 조작, 편집 서비스 구현 시 사용
---

# PDF Development
- PDF 렌더링과 PDF 콘텐츠 수정 기능을 명확히 구분한다.
- PDF.js는 렌더링 중심으로 사용한다.
- pdf-lib의 실제 지원 범위를 확인한 후 사용한다.
- qpdf는 구조 조작 작업에 제한적으로 사용한다.
- 페이지 회전, crop box, media box, 좌표계 변환을 테스트한다.
- 저장 전 원본 보존 및 임시 파일 전략을 적용한다.
- 암호화·서명 문서의 제약을 사용자에게 안내한다.
- 기능별 자동 테스트를 작성한다.
