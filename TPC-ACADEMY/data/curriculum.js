/*
 * TPC 아카데미 커리큘럼 데이터
 * - groups[].step  : 화면에 표시되는 단계 이름 (STEP 0 ~ STEP 11, 부록)
 * - groups[].key   : 색상 토큰 이름. css/design-system.css 의 --<key> 변수와 짝을 이룬다.
 * - items[].code   : 모듈 코드. 본문은 data/modules/<code>.html 에 있다.
 * - items[].url    : 원본(온라인) 아티팩트 주소
 * 모듈을 추가할 때는 여기에 항목을 넣고 data/modules/ 에 같은 코드의 HTML 파일을 둔다.
 */
window.TPC = window.TPC || {};
TPC.curriculum = {
  updated: "2026-12-16",
  stats: { hqRequests: 29 },
  groups: [
  {
    "step": "STEP 0",
    "key": "step-0",
    "group": "전체 지도",
    "items": [
      {
        "code": "MAP",
        "title": "Master Mind Map",
        "url": "https://claude.ai/artifact/2AjrwTa2zzcPhEsEa2npTD"
      }
    ]
  },
  {
    "step": "STEP 1",
    "key": "step-1",
    "group": "반도체",
    "items": [
      {
        "code": "M0",
        "title": "반도체 산업 전체 지도",
        "url": "https://claude.ai/artifact/9PsFvK1wFKhaooaPHfkDvP"
      },
      {
        "code": "M1",
        "title": "시장구조와 고객",
        "url": "https://claude.ai/artifact/KNX6WeqsTmrCnG3CEmXJRJ"
      },
      {
        "code": "M2",
        "title": "제품과 구조",
        "url": "https://claude.ai/artifact/WjDBc2zeDaRT8wb4raEGkS"
      },
      {
        "code": "M3",
        "title": "전공정 8대 공정",
        "url": "https://claude.ai/artifact/4U6fPLFoJ4UainwUVBdGzC"
      },
      {
        "code": "M4",
        "title": "전공정 장비 지도",
        "url": "https://claude.ai/artifact/5m22NTpteqcRSMjE8uAwMv"
      },
      {
        "code": "M5",
        "title": "장비 해부",
        "url": "https://claude.ai/artifact/JhaaFEwfJkBRXSkxabq89X"
      },
      {
        "code": "M6",
        "title": "후공정·테스트 장비",
        "url": "https://claude.ai/artifact/LrmKM62XDAn5GhRMaqpe5S"
      },
      {
        "code": "M7",
        "title": "자동화 구성·부품",
        "url": "https://claude.ai/artifact/JYN89ftfrzbfpHnNZ6UHhi"
      },
      {
        "code": "M8",
        "title": "TPC 적용성·경쟁사 대체",
        "url": "https://claude.ai/artifact/JcJh4bd5rAfUb1XZXoTLpe"
      },
      {
        "code": "M9",
        "title": "장비 Maker·고객·투자",
        "url": "https://claude.ai/artifact/5oDuTYq3CtGdFSQRLXCmBQ"
      },
      {
        "code": "M10",
        "title": "영업전략·현장 문제",
        "url": "https://claude.ai/artifact/DVqSxYiDVqwo2Aywfg3ezz"
      },
      {
        "code": "M11",
        "title": "종합 평가",
        "url": "https://claude.ai/artifact/Y9xjLSy99cqVLmwDmMRx8G"
      }
    ]
  },
  {
    "step": "STEP 2",
    "key": "step-2",
    "group": "디스플레이",
    "items": [
      {
        "code": "D0",
        "title": "디스플레이 산업 전체 지도",
        "url": "https://claude.ai/artifact/Q2Gycx3tdRYpznE9mCgXpW"
      },
      {
        "code": "D1",
        "title": "시장구조와 고객",
        "url": "https://claude.ai/artifact/Y6BmBZYexYCRXNkoXWnWU7"
      },
      {
        "code": "D2",
        "title": "제품과 구조",
        "url": "https://claude.ai/artifact/19FGnM4f8jJnhjuh4p5u2v"
      },
      {
        "code": "D3",
        "title": "제조공정 상세",
        "url": "https://claude.ai/artifact/HpF1q3xnwTM3ySWxruwRAD"
      },
      {
        "code": "D4",
        "title": "장비 해부",
        "url": "https://claude.ai/artifact/BJyGtbcvgMYatjy46FjimE"
      },
      {
        "code": "D5",
        "title": "자동화·부품·TPC·경쟁",
        "url": "https://claude.ai/artifact/25ASg6jCACoZqqcCLwqtFH"
      },
      {
        "code": "D6",
        "title": "장비 Maker·고객·투자",
        "url": "https://claude.ai/artifact/TZtueRY8ygxYvJa6Ur7WqR"
      },
      {
        "code": "D7",
        "title": "디스플레이 종합",
        "url": "https://claude.ai/artifact/GSu4ZxyJtJD6dPNe6H9esB"
      }
    ]
  },
  {
    "step": "STEP 3",
    "key": "step-3",
    "group": "2차전지",
    "items": [
      {
        "code": "B0",
        "title": "2차전지 산업 지도",
        "url": "https://claude.ai/artifact/Hpmxt8nA2dsh3QLZuHRrf4"
      },
      {
        "code": "B1",
        "title": "시장·고객과 제품 구조",
        "url": "https://claude.ai/artifact/UkpUvZmhaEHAhhvAsJhZbu"
      },
      {
        "code": "B2",
        "title": "전극 공정과 장비",
        "url": "https://claude.ai/artifact/5nvFHDbCfwcMz94JVh7jCp"
      },
      {
        "code": "B3",
        "title": "조립 공정과 장비",
        "url": "https://claude.ai/artifact/6mJKkt2kNYNtuRBPb6s1QY"
      },
      {
        "code": "B4",
        "title": "화성·모듈·팩",
        "url": "https://claude.ai/artifact/4b7zmT1A81PkHwYVJWFMrR"
      },
      {
        "code": "B5",
        "title": "자동화·TPC 2B·경쟁",
        "url": "https://claude.ai/artifact/W8qxYub9CQNwDR1D1GUrNi"
      },
      {
        "code": "B6",
        "title": "장비 Maker·고객·투자",
        "url": "https://claude.ai/artifact/JwuTh1XFs1jNmcAS7Q1vA8"
      },
      {
        "code": "B7",
        "title": "2차전지 종합",
        "url": "https://claude.ai/artifact/RfUksvgYJnzmg9is1f3iKS"
      }
    ]
  },
  {
    "step": "STEP 4",
    "key": "step-4",
    "group": "PCB/전자부품",
    "items": [
      {
        "code": "P0",
        "title": "PCB·전자부품 산업 지도",
        "url": "https://claude.ai/artifact/711PS8ZWSa9SVJsQG517f2"
      },
      {
        "code": "P1",
        "title": "제품과 공정",
        "url": "https://claude.ai/artifact/EQPqH2qF6WQJGPXQGcCqaw"
      },
      {
        "code": "P2",
        "title": "장비 해부",
        "url": "https://claude.ai/artifact/NTmKa7cCX56mCuJmgwsMDm"
      },
      {
        "code": "P3",
        "title": "자동화와 TPC",
        "url": "https://claude.ai/artifact/HphN6okpdQcPoPsxXSeMnH"
      },
      {
        "code": "P4",
        "title": "장비 Maker·고객·투자",
        "url": "https://claude.ai/artifact/6TvmVgTTNnMP48UKFYmuv2"
      },
      {
        "code": "P5",
        "title": "PCB 종합",
        "url": "https://claude.ai/artifact/5EiNkJo73X47nscgRAwDqa"
      }
    ]
  },
  {
    "step": "STEP 5",
    "key": "step-5",
    "group": "로봇/FA",
    "items": [
      {
        "code": "R0",
        "title": "로봇/FA 산업 지도",
        "url": "https://claude.ai/artifact/2qF2BYeMdn3WrwTw3ztaS7"
      },
      {
        "code": "R1",
        "title": "로봇 구조와 구동",
        "url": "https://claude.ai/artifact/VK6F5pEeNkaEZQvTbrFPT7"
      },
      {
        "code": "R2",
        "title": "로봇의 손",
        "url": "https://claude.ai/artifact/SMZAuYFHNrNcsBi9R7fack"
      },
      {
        "code": "R3",
        "title": "FA 셀 해부",
        "url": "https://claude.ai/artifact/WXjLUm62eHwej9TGPavS9o"
      },
      {
        "code": "R4",
        "title": "휴머노이드·액추에이터·경쟁",
        "url": "https://claude.ai/artifact/Ki6t9Lw9CeQbWGcYSufs7k"
      },
      {
        "code": "R5",
        "title": "로봇/FA 종합",
        "url": "https://claude.ai/artifact/F3kYQUpPqk1TDT3qb3pwBn"
      }
    ]
  },
  {
    "step": "STEP 6",
    "key": "step-6",
    "group": "자동차/자동차부품",
    "items": [
      {
        "code": "A0",
        "title": "자동차 산업 지도",
        "url": "https://claude.ai/artifact/MD76mU6kiYQ3n9CjZN7WF2"
      },
      {
        "code": "A1",
        "title": "제품과 공정",
        "url": "https://claude.ai/artifact/5UB9aqF9h9wsXNEC7hiucA"
      },
      {
        "code": "A2",
        "title": "장비 해부",
        "url": "https://claude.ai/artifact/FnhAScTv57TaGi4TVzqkyH"
      },
      {
        "code": "A3",
        "title": "자동화·TPC·경쟁",
        "url": "https://claude.ai/artifact/VtBVr4U2tcP1gEBzjKaxoy"
      },
      {
        "code": "A4",
        "title": "설비사·고객·투자",
        "url": "https://claude.ai/artifact/WwnvBxhtqbdDrCYXGDwwzA"
      },
      {
        "code": "A5",
        "title": "자동차 종합",
        "url": "https://claude.ai/artifact/V4VcukYxNySgQJthzS4rRb"
      }
    ]
  },
  {
    "step": "STEP 7",
    "key": "step-7",
    "group": "물류자동화",
    "items": [
      {
        "code": "L0",
        "title": "물류자동화 산업 지도",
        "url": "https://claude.ai/artifact/A2dwpmuzRWzb6uqA7rh9te"
      },
      {
        "code": "L1",
        "title": "공정과 장비 해부",
        "url": "https://claude.ai/artifact/V8d2MB69NeR4CPjk6FHy2T"
      },
      {
        "code": "L2",
        "title": "자동화·TPC·경쟁",
        "url": "https://claude.ai/artifact/JtkJMwKYY1MwzpAkTVZPR8"
      },
      {
        "code": "L3",
        "title": "SI·고객·투자",
        "url": "https://claude.ai/artifact/SEAsavUhw4NetYm6HUrELz"
      },
      {
        "code": "L4",
        "title": "물류자동화 종합",
        "url": "https://claude.ai/artifact/8exR4Cj55TkX2UPHHSvcFt"
      }
    ]
  },
  {
    "step": "STEP 8",
    "key": "step-8",
    "group": "기계/금속/공작기계",
    "items": [
      {
        "code": "G0",
        "title": "기계/금속 산업 지도",
        "url": "https://claude.ai/artifact/YSTj8u6qg5iDwQ4YwgC4Pa"
      },
      {
        "code": "G1",
        "title": "제품과 공정",
        "url": "https://claude.ai/artifact/RqqXyEAVZwR1N3fvrMru8A"
      },
      {
        "code": "G2",
        "title": "장비 해부",
        "url": "https://claude.ai/artifact/YJRd4fRr15vzr4X5KcxSKQ"
      },
      {
        "code": "G3",
        "title": "자동화·TPC·경쟁",
        "url": "https://claude.ai/artifact/7YtBHc66kAeysqMu6gkF2L"
      },
      {
        "code": "G4",
        "title": "Maker·고객·투자",
        "url": "https://claude.ai/artifact/AL45Rmrg7Q8sbwqvyTbhfZ"
      },
      {
        "code": "G5",
        "title": "기계/금속 종합",
        "url": "https://claude.ai/artifact/PGP5uhDa7fexxGkrNu9xTa"
      }
    ]
  },
  {
    "step": "STEP 9",
    "key": "step-9",
    "group": "식품/제약/포장",
    "items": [
      {
        "code": "F0",
        "title": "식품/제약/포장 산업 지도",
        "url": "https://claude.ai/artifact/B9j3XzcgVNcCGRMRaz6U1Q"
      },
      {
        "code": "F1",
        "title": "위생 설계와 공정",
        "url": "https://claude.ai/artifact/LHt51efLNtHjyTzQiy8YNp"
      },
      {
        "code": "F2",
        "title": "장비 해부",
        "url": "https://claude.ai/artifact/32cWBqoMxnDs1mia4rjZqz"
      },
      {
        "code": "F3",
        "title": "자동화·TPC·경쟁",
        "url": "https://claude.ai/artifact/YPz2ugoMV1xAKEricWifaT"
      },
      {
        "code": "F4",
        "title": "식품/제약 종합",
        "url": "https://claude.ai/artifact/KcNCA9WE6q8fxoEjPXpA2a"
      }
    ]
  },
  {
    "step": "STEP 10",
    "key": "step-10",
    "group": "에너지/태양광/ESS",
    "items": [
      {
        "code": "N0",
        "title": "에너지/ESS 산업 지도",
        "url": "https://claude.ai/artifact/V9qVr2me3a3kgy6TEkZ7xM"
      },
      {
        "code": "N1",
        "title": "공정과 장비 해부",
        "url": "https://claude.ai/artifact/STJ1UFnCLtqT9W9BhizXTR"
      },
      {
        "code": "N2",
        "title": "자동화·TPC·경쟁",
        "url": "https://claude.ai/artifact/9sM1iH1CcCAep7MhdqwLca"
      },
      {
        "code": "N3",
        "title": "Maker·고객·투자",
        "url": "https://claude.ai/artifact/HwrjkoQw86F7VjKDHdEtvu"
      },
      {
        "code": "N4",
        "title": "에너지 종합",
        "url": "https://claude.ai/artifact/AwXYdV3Vf2MCupJZQ8c5B2"
      }
    ]
  },
  {
    "step": "STEP 11",
    "key": "step-11",
    "group": "공통기술 핸드북",
    "items": [
      {
        "code": "H1",
        "title": "공압·진공 선정 핸드북",
        "url": "https://claude.ai/artifact/VaoW4QrsD8GdrW3vD6mQ62"
      },
      {
        "code": "H2",
        "title": "모션 선정 핸드북",
        "url": "https://claude.ai/artifact/SReHEiEfLWErAHw4KpefL6"
      }
    ]
  },
  {
    "step": "부록",
    "key": "appendix",
    "group": "본사 요청",
    "items": [
      {
        "code": "HQ",
        "title": "본사 요청 목록 (누적 29건)",
        "url": ""
      }
    ]
  }
]
};
