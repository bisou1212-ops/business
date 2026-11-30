"""중요 업체 후보 점수표(엑셀) 생성 스크립트.

사용: python3 research/99_종합/tools/build_account_scoring.py .
출력: research/99_종합/06_중요업체_후보_점수표.xlsx

- 업체별 점수(1~5)는 [자체분석]이며 아래 COMPANIES 표에서 고친다.
- 'W1 기존 거래'는 TPC 사내 자료가 없어 전부 2(미확인)로 두었다. 사내 실적을 받으면 엑셀에서 바로 고치면 된다.
- DB 연계 유닛 수는 통합 DB(04_통합_장비유닛_DB.csv)를 'DB_유닛' 시트에 넣고 COUNTIFS로 센다.
"""
import csv
import sys
from pathlib import Path

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.formatting.rule import CellIsRule, FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
DB = ROOT / "research/99_종합/04_통합_장비유닛_DB.csv"
OUT = ROOT / "research/99_종합/06_중요업체_후보_점수표.xlsx"

FONT = "Arial"
F = Font(name=FONT, size=10)
FB = Font(name=FONT, size=10, bold=True)
FH = Font(name=FONT, size=10, bold=True, color="FFFFFF")
FIN = Font(name=FONT, size=10, color="0000FF")  # 하드코딩 입력값 (파란색)
FT = Font(name=FONT, size=14, bold=True)
HDR = PatternFill("solid", fgColor="1F3864")
SUB = PatternFill("solid", fgColor="D9E1F2")
YEL = PatternFill("solid", fgColor="FFFF00")
GRY = PatternFill("solid", fgColor="F2F2F2")
THIN = Side(style="thin", color="BFBFBF")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
WRAP = Alignment(wrap_text=True, vertical="top")
CEN = Alignment(horizontal="center", vertical="center", wrap_text=True)

# ---------------------------------------------------------------------------
# 업체 후보 (33개사). 근거: research/0N_*/ 심층조사 2·3·5·7장, 종합보고서 6·8장
# 필드: 업체, 구분, 산업, 권역, 소재지확인, 주력장비, 2027 연결 프로젝트, 근거태그,
#       DB키, 대표품목, 묶음품목, 경쟁사, 해외연계,
#       A1 수요확실성, A2 적용규모, A3 접근성, A4 전략성, W1 기존거래, W2 경쟁강도(역), W3 설계타이밍, W4 제품적합도,
#       매출시점, 선정근거, 다음 행동(2026.12~2027.1Q)
# ---------------------------------------------------------------------------
COMPANIES = [
    ("한미반도체", "장비 OEM", "반도체", "인천", "확인", "TC본더, 다이본더, 소잉·비전 플레이스먼트, 하이브리드본더(2027년 말 목표)",
     "SK하이닉스 청주 P&T7 (2027년 말 완공), Micron HBM 증설", "[확정]/[계획공개]", "한미반도체",
     "코어형 리니어모터 + 리니어 스테이지 (본딩 스테이지 XY)", "크로스롤러, 진공기기, 솔레노이드밸브, 실린더",
     "Akribis, Yaskawa, Panasonic, 자체 설계", "Micron(미국·대만) 향 장비 동반",
     5, 5, 5, 5, 2, 3, 5, 5, "2027",
     "TC본더 세계 1위, P&T7 발주 전 설계 반영 시기. 본사와 같은 인천", "본딩 스테이지 XY 리니어모터 샘플 제안, 설계팀 기술 미팅"),
    ("테크윙", "장비 OEM", "반도체", "화성·안성", "확인 필요", "메모리 테스트 핸들러, 큐브 프로버",
     "P&T7·HBM/DDR5 테스트 생산능력 확대", "[자체분석]", "테크윙",
     "리니어모터 직교 갠트리 (다중 피커)", "진공패드·이젝터, 실린더, 솔레노이드밸브",
     "자체 설계, Yamaha, IAI, SMC", "Micron·해외 메모리 고객 향 핸들러",
     5, 5, 4, 4, 2, 3, 5, 5, "2027",
     "핸들러 1대당 공압·진공·모션 수량 최대", "피커 갠트리 리니어모터·진공 묶음 견적"),
    ("세메스", "장비 OEM", "반도체", "천안·화성", "확인", "세정, 트랙, OHT, 테스트 핸들러, 하이브리드본더",
     "삼성 평택 P4 (2027년 2월 완공 목표), P5, HBM 패키징", "[계획공개]", "세메스",
     "클린 실린더·솔레노이드밸브·진공기기 (전공정)", "리니어모터 (핸들러·본더), 클린 리니어",
     "SMC, CKD, Festo", "삼성 해외 팹(테일러) 동반",
     5, 5, 4, 5, 2, 2, 4, 4, "2027",
     "국내 최대 장비사, 공압 전 품목 + 리니어 수요", "구매·설계 등록 현황 확인, 핸들러·하이브리드본더 리니어 제안"),
    ("한화세미텍", "장비 OEM", "반도체", "창원·판교", "확인", "TC본더, 하이브리드본더(SHBS Nano), 칩마운터",
     "SK하이닉스 HBM (P&T7)", "[자체분석]", "한화세미텍",
     "리니어모터 스테이지 (본더 정렬)", "크로스롤러, 진공기기",
     "Yaskawa, 자체(칩마운터 모션 내재화)", "—",
     4, 4, 2, 4, 2, 3, 4, 5, "2027",
     "한미반도체와 함께 TC본더 2강", "판교 개발조직 접촉, 본더 스테이지 사양 확보"),
    ("넥스틴", "장비 OEM", "반도체·검사", "화성", "확인", "패턴 결함 검사장비",
     "국내 전공정 계측 증가, 중국 수출", "[자체분석]", "넥스틴",
     "코어리스 리니어모터 XY 스캔 스테이지", "진공척, 솔레노이드밸브",
     "Aerotech, PI, Akribis", "중국 고객 향 장비",
     4, 4, 5, 4, 2, 3, 4, 5, "2027",
     "국산 결함검사, 스캔 스테이지 수입 대체", "스캔 스테이지 사양(속도·평탄도) 확인 후 시제품 제안"),
    ("오로스테크놀로지", "장비 OEM", "반도체·검사", "화성·오산", "확인 필요", "오버레이·박막 계측",
     "전공정 계측 수요", "[자체분석]", "오로스",
     "리니어모터 스테이지 (보조축·반송)", "진공기기, 리니어 스테이지",
     "에어베어링 스테이지(PI·Aerotech)", "중국 고객",
     4, 3, 5, 3, 2, 2, 3, 3, "2027",
     "주 스테이지는 에어베어링 [공개] → 보조축부터", "반송·보조축 적용처 확인"),
    ("파크시스템스", "장비 OEM", "반도체·검사", "수원", "확인", "산업용 AFM",
     "검사장비 OEM 수주 확대", "[자체분석]", "파크시스템스",
     "리니어 스테이지 (샘플 거친 위치결정)", "진공기기",
     "피에조 + 수입 스테이지", "해외 고객 향 장비",
     4, 3, 5, 4, 2, 2, 3, 3, "2027",
     "AFM 세계 1위권, 레퍼런스 가치", "샘플 스테이지 구성 확인"),
    ("제우스", "장비 OEM", "반도체·디스플레이", "화성", "확인", "습식 세정, 후공정 PLP, 디스플레이 세정",
     "미국 고객 후공정 장비 (2027년부터), 전공정 발주 재개", "[업계전망]", "제우스",
     "리니어모터 갠트리 (PLP), 세정 노즐 리니어", "내약품 실린더, 솔레노이드밸브, 진공기기",
     "SMC, CKD", "미국 고객 향 장비",
     4, 4, 5, 3, 2, 3, 4, 4, "2027",
     "후공정 비중 확대 → 모션 수요 증가", "PLP 갠트리 사양 확인, 세정 노즐축 제안"),
    ("이오테크닉스", "장비 OEM", "반도체", "안양·화성", "확인 필요", "레이저 마커, 그루빙, 어닐링",
     "어드밴스드 패키징 증가", "[자체분석]", "이오테크닉스",
     "리니어모터 XY 스테이지 (그루빙 X축)", "직교로봇, 진공기기, 실린더",
     "Akribis, HIWIN", "해외 OSAT 향",
     4, 4, 4, 3, 2, 3, 3, 5, "2027",
     "레이저 장비 국산 1위, 고속 XY 수요", "그루빙·마킹 XY 스테이지 제안"),
    ("AP시스템", "장비 OEM", "디스플레이", "화성", "확인", "ELA, LLO, ALD",
     "Visionox V5 허페이 (공급계약), 삼성 A6 램프업", "[확정]", "AP시스템",
     "코어형 리니어모터 대형 스캔 스테이지 (듀얼)", "진공기기, 실린더",
     "수입 대형 스테이지", "중국(Visionox) 향 장비 동반",
     4, 4, 5, 3, 2, 3, 4, 5, "2027",
     "ELA 점유율 높음, 2026 상반기 사상 최대 실적", "중국 수주분 스테이지 부품 스펙인"),
    ("필옵틱스", "장비 OEM", "디스플레이·반도체", "화성", "확인 필요", "레이저 커팅, 유리기판 TGV·싱귤레이션",
     "유리기판 (앱솔릭스·삼성전기)", "[업계전망]", "필옵틱스",
     "리니어모터 대형 XY 스테이지 (TGV)", "직교로봇, 진공기기",
     "Akribis, HIWIN", "앱솔릭스 미국 공장",
     3, 4, 5, 4, 2, 3, 3, 5, "2027",
     "유리기판은 반도체 패키징 신시장", "TGV 장비 스테이지 공동 개발 제안"),
    ("HB테크놀러지", "장비 OEM", "디스플레이·검사", "천안·아산", "확인 필요", "마스크 결함검사, AOI, 유리기판 검사",
     "BOE B16 마스크 검사 수주", "[확정]", "HB테크",
     "리니어모터 갠트리 (카메라 이동)", "진공기기, 실린더",
     "수입 리니어", "중국(BOE) 향 장비",
     4, 4, 4, 3, 2, 3, 4, 5, "2027",
     "중국 수주 장비 제작 중", "검사 갠트리 사양 확인"),
    ("선익시스템", "장비 OEM", "디스플레이", "화성", "확인 필요", "8.6세대 OLED 증착기, OLEDoS 증착기",
     "BOE B16 2단계 수주(2026-02), 중국 OLEDoS", "[확정]", "선익",
     "직교로봇 (대기측 반송)", "진공기기, 실린더, 솔레노이드밸브, OLEDoS 반송 리니어",
     "SMC, 수입 반송", "중국 패널사 향 장비",
     4, 3, 5, 3, 2, 3, 4, 4, "2027",
     "2027 디스플레이 장비 매출 1위 전망", "대기측 반송·로드락 공압 제안"),
    ("하나기술", "장비 OEM", "2차전지", "화성", "확인", "스태킹, 와인더, 노칭, 모듈",
     "인도 수주, 46시리즈·ESS", "[업계전망]", "하나기술",
     "코어형 리니어모터 (스태킹 테이블 왕복축)", "진공기기, 공압 실린더, 솔레노이드밸브, 직교로봇",
     "중국 장비사 부품, AirTAC, HIWIN", "인도 셀 공장 향 장비",
     3, 5, 5, 3, 2, 2, 3, 4, "2027",
     "DB 연계 유닛 최다, 단 2026 상반기 매출 57% 감소", "수주 건별 선별 대응, 스태킹 고속축 제안"),
    ("필에너지", "장비 OEM", "2차전지", "화성", "확인 필요", "레이저 노칭, 스태킹, 46파이 와인더",
     "46시리즈 (삼성SDI), 유럽 셀사", "[자체분석]", "필에너지",
     "리니어 스테이지 (노칭·사행 보정)", "리니어모터, 실린더, 진공기기",
     "HIWIN, SMC", "유럽 셀사 향",
     3, 4, 5, 3, 2, 3, 3, 5, "2027",
     "필옵틱스 계열, 화성 동선", "노칭 장비 스테이지 제안"),
    ("엠플러스", "장비 OEM", "2차전지", "청주 오창", "확인 필요", "파우치 조립 (스태킹, 탭 용접, 패키징)",
     "LGES 오창 ESS LFP 라인 (2027년 양산)", "[계획공개]", "엠플러스",
     "리니어모터 + 직교로봇 (스태킹·이재)", "진공기기, 실린더(가압), 그리퍼",
     "AirTAC, HIWIN", "—",
     4, 5, 4, 3, 2, 3, 4, 4, "2027",
     "오창 LFP 라인 연계 가능성 (확인 필요)", "LGES 오창 장비 공급사 확인"),
    ("원익피앤이", "장비 OEM", "2차전지", "수원", "확인", "충방전기, 포메이션",
     "ESS 라인 전환", "[자체분석]", "원익피앤이",
     "공압 실린더 대량 (컨택 핀 승강)", "솔레노이드밸브, 압력스위치, 전동 액추에이터",
     "SMC, AirTAC", "—",
     3, 3, 5, 2, 2, 2, 3, 4, "2027",
     "실린더 대량 물량, 가격 경쟁 심함", "컨택 핀 승강 실린더 표준화 제안"),
    ("이노메트리", "장비 OEM", "2차전지·검사", "화성", "확인 필요", "X-ray·CT 검사",
     "46시리즈 검사", "[자체분석]", "이노메트리",
     "리니어 스테이지 (시료 XY)", "직교로봇, 진공기기, 그리퍼",
     "HIWIN, 수입", "—",
     3, 3, 5, 3, 2, 3, 3, 4, "2027",
     "검사장비 OEM, 2차전지 사이클 분산", "검사 스테이지 사양 확인"),
    ("현대모비스", "Tier1 (라인)", "자동차·로봇", "평택·국내", "확인 필요", "PE모듈·전장 조립, 로봇 액추에이터 라인",
     "로봇 액추에이터 (보스턴 다이내믹스 아틀라스), 전동화", "[계획공개]", "현대모비스",
     "전동 액추에이터 (압입) + 리니어 스테이지", "직교로봇, 그리퍼, 진공기기",
     "SMC, 그룹 SI·사양서", "해외 공장 설비 동반",
     4, 4, 4, 5, 2, 2, 3, 4, "2027",
     "액추에이터 양산 라인 설비 + 전동화", "라인 설비 제작사(SI) 파악 후 설비사 경유 제안"),
    ("LG마그나 이파워트레인", "Tier1 (라인)", "자동차", "인천", "확인", "구동모터·인버터 조립 (헤어핀)",
     "— (2027 신규 투자 미확인)", "[자체분석]", "헤어핀",
     "직교로봇 (헤어핀 삽입·용접 XY)", "그리퍼, 리니어 스테이지",
     "SMC, 수입 설비 부품", "글로벌 공장 표준 설비",
     2, 3, 5, 3, 2, 2, 3, 4, "2027",
     "본사 인근, 헤어핀 라인", "생산기술팀 MRO·개조 수요 확인"),
    ("에스에프에이", "장비 OEM·SI", "물류·2차전지·디스플레이", "화성", "확인", "물류 자동화, 글라스 반송, 2차전지 조립",
     "물류센터 자동화, 삼성디스플레이 A6, 삼성SDI", "[자체분석]", "에스에프에이",
     "직교로봇 (피킹·이재)", "실린더, 진공기기, 그리퍼, 솔레노이드밸브",
     "SMC, Yamaha, IAI", "해외 물류·배터리 라인",
     4, 5, 5, 4, 2, 3, 4, 4, "2027",
     "3개 산업에 걸친 최대 자동화 SI", "사업부별 표준 직교로봇 모듈 제안"),
    ("현대무벡스", "물류 SI", "일반자동화(물류)", "서울", "확인 필요", "소터, AS/RS, 피킹",
     "물류센터 자동화", "[자체분석]", "물류 SI",
     "직교로봇 (피킹 갠트리)", "실린더, 솔레노이드밸브, 전동 액추에이터",
     "SMC, AirTAC", "—",
     4, 4, 3, 3, 2, 3, 4, 4, "2027",
     "물류 SI 3사 중 하나", "소터·스토퍼 공압 표준품 등록"),
    ("두산로지스틱스솔루션", "물류 SI", "일반자동화(물류)", "확인 필요", "확인 필요", "셔틀, 소터, 피킹, 컨베이어",
     "다이소 양주허브센터 (1,620억원)", "[확정]", "물류 SI",
     "직교로봇 (피킹·팔레타이징)", "진공기기, 실린더, 솔레노이드밸브",
     "SMC, 수입 로봇", "—",
     5, 4, 3, 3, 2, 3, 4, 4, "2027",
     "확정 수주 프로젝트 보유", "다이소 프로젝트 설비 부품 견적"),
    ("DN솔루션즈", "장비 OEM", "일반자동화(공작기계)", "창원", "확인", "공작기계 로더·APC 자동화",
     "공작기계 수주 호조", "[자체분석]", "공작기계사",
     "직교로봇 (갠트리 로더)", "그리퍼, 클램프 실린더",
     "자체·일본 로더", "해외 공작기계 판매 동반",
     3, 3, 2, 3, 2, 3, 3, 4, "2027",
     "갠트리 로더 표준 옵션화 가능", "로더 옵션 공동 개발 제안"),
    ("한화에어로스페이스", "수요처 (방산)", "일반자동화(방산)", "대전·창원", "확인", "가공 셀, 조립·검사",
     "설비투자 1조원 (2025~2026, 보도)", "[계획공개]", "방산 SI",
     "리니어 스테이지 (검사 위치결정)", "직교로봇, 그리퍼, 클램프 실린더",
     "SMC, 수입", "해외 현지 생산 1.3조원",
     4, 3, 4, 4, 2, 3, 3, 4, "2027",
     "방산 증설, 대전 거점", "방산 SI 경유 조립·검사 라인 접근"),
    ("에스비비테크", "부품사 (라인)", "로봇", "천안", "확인", "감속기·액추에이터 양산 라인",
     "천안 액추에이터 전용 공장 (2026 하반기 본격 양산)", "[확정]", "에스비비테크",
     "전동 액추에이터 (압입) + 리니어 스테이지 (동축 정렬)", "직교로봇, 그리퍼, 공압",
     "SMC, IAI", "—",
     5, 4, 4, 5, 2, 3, 5, 4, "2027",
     "액추에이터 조립·검사 라인 1순위 (액추에이터는 경쟁 관계)", "조립 라인 설비사·생산기술 접촉"),
    ("레인보우로보틱스", "로봇 제조사", "로봇", "대전·세종", "확인 필요", "협동로봇, 휴머노이드",
     "정부 국산 휴머노이드 구매(2027년 250대), 세종 공장", "[계획공개]", "TPC|",
     "TPC 휴머노이드 액추에이터 (회전·직선·핑거)", "그리퍼, 진공기기 (엔드이펙터)",
     "액추에이터 내재화(추정), 중국 Tuopu·Sanhua", "—",
     3, 2, 4, 5, 2, 3, 3, 3, "2028+",
     "국산 휴머노이드 대표 업체, 2028 양산 대비", "액추에이터 샘플 평가 제안"),
    ("한국기계연구원", "연구기관", "로봇", "대전", "확인", "KAIROS 휴머노이드",
     "KAIROS 1세대 공개 (2027년 4월)", "[계획공개]", "TPC|",
     "TPC 휴머노이드 액추에이터 (공동 평가)", "—",
     "국내 액추에이터사", "—",
     4, 2, 4, 5, 2, 4, 4, 3, "2028+",
     "국산 부품 평가 → 레퍼런스", "KAIROS 공개 전 공동 평가 협약"),
    ("에스피지", "부품사 (라인)", "로봇", "인천", "확인 필요", "정밀 감속기, 액추에이터 양산",
     "액추에이터 양산 (2027, 보도)", "[계획공개]", "에스피지",
     "전동 액추에이터 + 리니어 스테이지 (조립 라인)", "직교로봇, 그리퍼",
     "SMC, IAI", "—",
     4, 3, 5, 4, 2, 3, 4, 4, "2027",
     "본사 인근, 2027 양산 개시", "양산 라인 설비 사양 확인"),
    ("두산로보틱스", "로봇 제조사", "로봇", "수원", "확인", "협동로봇, 솔루션",
     "미국 거점 증설 (원엑시아 인수)", "[계획공개]", "로봇사",
     "직교로봇 (7축 주행축)", "그리퍼, 진공기기 (엔드이펙터)",
     "Schunk, OnRobot, 수입", "북미 솔루션 동반",
     3, 3, 5, 3, 2, 3, 3, 4, "2027",
     "협동로봇 솔루션 주변장치", "엔드이펙터 공식 호환 부품 등록"),
    ("인텍플러스", "장비 OEM", "광학검사", "대전", "확인 필요", "3D 비전 (반도체 패키지·기판)",
     "2026 공급계약 724억원", "[확정]", "인텍플러스",
     "리니어모터 갠트리 (XY)", "리니어 스테이지, 진공기기",
     "Akribis, HIWIN", "해외 반도체 고객 향",
     5, 4, 4, 4, 2, 3, 4, 5, "2027",
     "확정 수주로 생산 확대", "갠트리 리니어모터 대체 제안"),
    ("고영테크놀러지", "장비 OEM", "광학검사·의료", "용인", "확인", "3D SPI·AOI, 수술 로봇",
     "검사장비 OEM 생산 확대, 머신비전 +8.3%", "[자체분석]", "고영",
     "리니어모터 갠트리 (XY)", "전동 액추에이터, 실린더 (컨베이어 폭 조정·클램프)",
     "Akribis, 자체 설계", "해외 전자 고객 향",
     4, 4, 4, 4, 2, 3, 3, 5, "2027",
     "3D 검사 세계 상위, 대수 많음", "갠트리 사양 확인, 공동 개발 제안"),
    ("삼성바이오로직스 (SI 경유)", "수요처 (바이오)", "의료·바이오", "인천 송도", "확인", "DP·PFS 라인",
     "ADC DP (2027년 1분기), PFS 완전 자동화 (2027년 10월)", "[계획공개]", "해외·국내 SI",
     "전동 액추에이터 (플런저 로드 삽입)", "직교로봇, 위생형 공압 (TPC 라인업 확인 필요)",
     "Syntegon·Groninger 내장 부품", "—",
     4, 3, 5, 4, 2, 2, 4, 2, "2027",
     "본사 인접 2027 신규 라인, 위생 인증 장벽", "국내 SI 파악, 주변 설비부터 진입"),
]

# 제품 기준 (research/00_TPC_제품기준표.md). 홈페이지 검증 전.
PRODUCTS = [
    ("공압", "공압 실린더", "✅ 2차 자료 확인", "MarketScreener, komachine"),
    ("공압", "가이드 실린더", "⚠️ 지침 기재만", "지침"),
    ("공압", "로터리 액추에이터", "⚠️ 지침 기재만", "지침"),
    ("공압", "솔레노이드밸브", "✅ 2차 자료 확인", "MarketScreener"),
    ("공압", "진공기기 (이젝터·패드)", "✅ 2차 자료 확인", "MarketScreener"),
    ("공압", "그리퍼 (에어척)", "✅ 2차 자료 확인", "MarketScreener"),
    ("공압", "에어유닛 (FRL)", "✅ 2차 자료 확인", "MarketScreener"),
    ("공압", "압력스위치", "✅ 2차 자료 확인", "MarketScreener"),
    ("공압", "클린룸 기기", "✅ 2차 자료 확인", "MarketScreener"),
    ("공압", "위생형·내약품 공압", "❓ 미확인", "—"),
    ("모션", "리니어모터 (코어형·코어리스·슬롯리스)", "✅ 2차 자료 확인", "Panasonic 파트너 카탈로그, 아시아경제"),
    ("모션", "리니어 스테이지 / 갠트리 스테이지", "✅ 2차 자료 확인", "kidd.co.kr"),
    ("모션", "직교로봇", "✅ 2차 자료 확인 (구 카탈로그 시리즈)", "komachine"),
    ("모션", "클린 리니어", "✅ 2차 자료 확인", "komachine"),
    ("모션", "전동 액추에이터 / 리니어 로봇", "✅ 2차 자료 확인", "komachine"),
    ("모션", "서보모터", "✅ 2차 자료 확인", "komachine"),
    ("모션", "크로스롤러", "✅ 2차 자료 확인", "komachine"),
    ("모션", "LM GUIDE (단품)", "⚠️ 지침 기재만", "지침"),
    ("모션", "BALL SCREW (단품)", "⚠️ 지침 기재만", "지침"),
    ("로봇", "휴머노이드 액추에이터 (회전3·직선3·핑거1)", "✅ 2026-09 출시 보도", "아시아경제 2026-09-02"),
]

# 가중치 (안내 시트, 사용자가 바꿀 수 있음)
A_WEIGHTS = [("A1 2027 수요 확실성", 0.30, "투자·수주 근거 태그: [확정]=5, [계획공개]=4, [업계전망]=3, [자체분석]=2~3"),
             ("A2 TPC 적용 규모", 0.30, "DB 연계 S·A 유닛 수와 모션(고단가) 비중"),
             ("A3 접근성", 0.15, "인천·화성·수원·평택=5, 천안·청주·대전·용인·안성=4, 서울·위치 미확인=3, 창원 등 원거리=2"),
             ("A4 전략·파급성", 0.25, "레퍼런스 효과, 다른 고객으로 확산 가능성, 장기 시장")]
W_WEIGHTS = [("W1 기존 거래", 0.30, "1 없음, 2 미확인(기본값), 3 소량 거래, 4 정기 거래, 5 주력 공급(점유율 높음). ★사내 자료로 입력"),
             ("W2 경쟁 강도(역)", 0.25, "5=경쟁 약함, 1=그룹 사양서·내재화·저가 경쟁으로 진입 어려움"),
             ("W3 설계 반영 타이밍", 0.25, "5=2026.12~2027.1Q에 설계 중(발주 6~12개월 전), 3=수시, 1=이미 확정"),
             ("W4 제품 적합도", 0.20, "5=TPC 확인 제품이 핵심 유닛에 맞음, 3=일부 적합, 2=라인업 확인 필요 제품 의존")]


def style_header(ws, row, ncol):
    for c in range(1, ncol + 1):
        cell = ws.cell(row=row, column=c)
        cell.font, cell.fill, cell.alignment, cell.border = FH, HDR, CEN, BOX


def main():
    rows = list(csv.DictReader(open(DB, encoding="utf-8-sig")))
    wb = Workbook()

    # ---------------- 안내 시트 ----------------
    g = wb.active
    g.title = "안내"
    g["A1"] = "2027 중요 업체 후보 점수표 — 안내"
    g["A1"].font = FT
    notes = [
        "목적: 33개 후보 업체를 매력도와 승률로 점수화해 Top 10(업체별 상세 계획 대상)과 공략 그룹을 정한다.",
        "근거: research/01~07 산업별 심층조사, 99_종합/00_2027_TPC_종합보고서, 04_통합_장비유닛_DB.csv (조사 기준일 2026-11-24).",
        "점수(1~5)는 모두 [자체분석]이다. 파란 글씨 = 입력값(고칠 수 있음), 검은 글씨 = 수식.",
        "노란 칸 = 반드시 사내 자료로 채울 값. 'W1 기존 거래'는 지금 전부 2(미확인)라서 공략 그룹 대부분이 '신규 전략'으로 나온다.",
        "제품: TPC 공식 홈페이지(tpcrobotics.com) 검증 전이다. 이번 세션에서 홈페이지 인증서 문제로 접속하지 못했다. '제품_검증' 시트 참조.",
        "재생성: python3 research/99_종합/tools/build_account_scoring.py .",
    ]
    for i, t in enumerate(notes, start=3):
        g.cell(row=i, column=1, value=t).font = F

    r = 10
    g.cell(row=r, column=1, value="매력도 가중치").font = FB
    g.cell(row=r + 1, column=1, value="항목"); g.cell(row=r + 1, column=2, value="가중치"); g.cell(row=r + 1, column=3, value="점수 기준")
    style_header(g, r + 1, 3)
    for i, (name, w, desc) in enumerate(A_WEIGHTS):
        g.cell(row=r + 2 + i, column=1, value=name).font = F
        c = g.cell(row=r + 2 + i, column=2, value=w); c.font = FIN; c.number_format = "0%"
        g.cell(row=r + 2 + i, column=3, value=desc).font = F
    g.cell(row=r + 6, column=1, value="합계").font = FB
    g.cell(row=r + 6, column=2, value="=SUM(B12:B15)").number_format = "0%"

    r = 18
    g.cell(row=r, column=1, value="승률 가중치").font = FB
    g.cell(row=r + 1, column=1, value="항목"); g.cell(row=r + 1, column=2, value="가중치"); g.cell(row=r + 1, column=3, value="점수 기준")
    style_header(g, r + 1, 3)
    for i, (name, w, desc) in enumerate(W_WEIGHTS):
        g.cell(row=r + 2 + i, column=1, value=name).font = F
        c = g.cell(row=r + 2 + i, column=2, value=w); c.font = FIN; c.number_format = "0%"
        g.cell(row=r + 2 + i, column=3, value=desc).font = F
    g.cell(row=r + 6, column=1, value="합계").font = FB
    g.cell(row=r + 6, column=2, value="=SUM(B20:B23)").number_format = "0%"

    r = 26
    g.cell(row=r, column=1, value="종합점수 · 그룹 기준").font = FB
    params = [("매력도 비중", 0.6, "0%", "종합 = 매력도×비중 + 승률×(1-비중)"),
              ("신규 전략 기준 (매력도)", 70, "0", "기존 거래가 없고 매력도가 이 값 이상이면 '신규 전략', 미만이면 '육성'"),
              ("Top N", 10, "0", "업체별 상세 계획 대상 수")]
    for i, (name, v, fmt, desc) in enumerate(params):
        g.cell(row=r + 1 + i, column=1, value=name).font = F
        c = g.cell(row=r + 1 + i, column=2, value=v); c.font = FIN; c.number_format = fmt
        g.cell(row=r + 1 + i, column=3, value=desc).font = F
    g.cell(row=31, column=1, value="공략 그룹 규칙").font = FB
    rules = ["매출 시점 '2028+' → 육성 (평가·레퍼런스 확보 단계)",
             "W1 = 5 → 방어 (기존 대형 고객, 점유 유지)",
             "W1 = 3~4 → 확대 (거래는 있으나 점유 낮음, 품목 확대)",
             "W1 = 1~2 이고 매력도 ≥ 기준 → 신규 전략 / 미만 → 육성"]
    for i, t in enumerate(rules):
        g.cell(row=32 + i, column=1, value=t).font = F
    g.column_dimensions["A"].width = 26
    g.column_dimensions["B"].width = 10
    g.column_dimensions["C"].width = 95

    # ---------------- DB 시트 ----------------
    d = wb.create_sheet("DB_유닛")
    cols = list(rows[0].keys()) + ["매칭키 (제조업체|장비명|세부유닛)"]
    for j, h in enumerate(cols, 1):
        d.cell(row=1, column=j, value=h)
    style_header(d, 1, len(cols))
    for i, x in enumerate(rows, start=2):
        for j, h in enumerate(cols[:-1], 1):
            d.cell(row=i, column=j, value=x[h]).font = F
        d.cell(row=i, column=len(cols), value=f"{x['주요제조업체']}|{x['장비명']}|{x['세부유닛']}").font = F
    grade_col = get_column_letter(cols.index("영업기회등급") + 1)
    key_col = get_column_letter(len(cols))
    last = len(rows) + 1
    d.freeze_panes = "A2"
    d.auto_filter.ref = f"A1:{key_col}{last}"
    for j in range(1, len(cols) + 1):
        d.column_dimensions[get_column_letter(j)].width = 16

    # ---------------- 점수표 ----------------
    s = wb.create_sheet("업체_점수표", 1)
    s["A1"] = "2027 중요 업체 후보 점수표 (33개사) — 점수는 [자체분석], 노란 칸은 사내 자료로 입력"
    s["A1"].font = FT
    heads = ["No", "업체명", "구분", "산업", "권역", "소재지", "주력 장비", "2027 연결 프로젝트", "근거 태그",
             "DB 매칭키", "DB S유닛", "DB A유닛", "DB B유닛",
             "대표 품목 (Lead)", "묶음 품목 (Bundle)", "주요 경쟁사·대체 대상", "해외 연계",
             "A1 수요확실성", "A2 적용규모", "A3 접근성", "A4 전략성",
             "W1 기존거래", "W2 경쟁강도(역)", "W3 설계타이밍", "W4 제품적합도", "매출 시점",
             "매력도 (100)", "승률 (100)", "종합 (100)", "순위", "공략 그룹", "Top N",
             "선정 근거", "다음 행동 (2026.12~2027.1Q)"]
    HR = 3
    for j, h in enumerate(heads, 1):
        s.cell(row=HR, column=j, value=h)
    style_header(s, HR, len(heads))
    first = HR + 1
    n = len(COMPANIES)
    lastr = first + n - 1
    for i, co in enumerate(COMPANIES):
        r = first + i
        (name, kind, ind, region, loc, equip, proj, tag, key, lead, bundle, comp, overseas,
         a1, a2, a3, a4, w1, w2, w3, w4, horizon, why, nxt) = co
        vals = [i + 1, name, kind, ind, region, loc, equip, proj, tag, key]
        for j, v in enumerate(vals, 1):
            s.cell(row=r, column=j, value=v)
        for j, gr in zip((11, 12, 13), ("S", "A", "B")):
            s.cell(row=r, column=j,
                   value=f'=COUNTIFS(DB_유닛!${key_col}$2:${key_col}${last},"*"&$J{r}&"*",DB_유닛!${grade_col}$2:${grade_col}${last},"{gr}")')
        for j, v in enumerate([lead, bundle, comp, overseas], 14):
            s.cell(row=r, column=j, value=v)
        for j, v in enumerate([a1, a2, a3, a4, w1, w2, w3, w4, horizon], 18):
            c = s.cell(row=r, column=j, value=v)
            c.font = FIN
        s.cell(row=r, column=22).fill = YEL
        s.cell(row=r, column=22).comment = None
        s.cell(row=r, column=27, value=f"=(R{r}*안내!$B$12+S{r}*안내!$B$13+T{r}*안내!$B$14+U{r}*안내!$B$15)*20")
        s.cell(row=r, column=28, value=f"=(V{r}*안내!$B$20+W{r}*안내!$B$21+X{r}*안내!$B$22+Y{r}*안내!$B$23)*20")
        s.cell(row=r, column=29, value=f"=ROUND(AA{r}*안내!$B$27+AB{r}*(1-안내!$B$27),2)")
        # 동점은 위쪽 행 우선
        s.cell(row=r, column=30, value=f"=RANK(AC{r},$AC${first}:$AC${lastr})+COUNTIF($AC${first}:AC{r},AC{r})-1")
        s.cell(row=r, column=31,
               value=f'=IF(Z{r}="2028+","육성",IF(V{r}>=5,"방어",IF(V{r}>=3,"확대",IF(AA{r}>=안내!$B$28,"신규 전략","육성"))))')
        s.cell(row=r, column=32, value=f'=IF(AD{r}<=안내!$B$29,"Top "&AD{r},"")')
        s.cell(row=r, column=33, value=why)
        s.cell(row=r, column=34, value=nxt)
        for j in range(1, len(heads) + 1):
            c = s.cell(row=r, column=j)
            if c.font != FIN:
                c.font = F
            c.border = BOX
            c.alignment = CEN if j in (1, 9, 11, 12, 13, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32) else WRAP
        for j in (27, 28, 29):
            s.cell(row=r, column=j).number_format = "0.0"
    s.cell(row=HR, column=22).comment = Comment("TPC 사내 거래 실적으로 입력: 1 없음 / 2 미확인 / 3 소량 / 4 정기 / 5 주력 공급", "Claude")
    dv = DataValidation(type="whole", operator="between", formula1="1", formula2="5", allow_blank=False)
    s.add_data_validation(dv)
    dv.add(f"R{first}:Y{lastr}")
    dvh = DataValidation(type="list", formula1='"2027,2028+"')
    s.add_data_validation(dvh)
    dvh.add(f"Z{first}:Z{lastr}")
    # 조건부 서식: Top N 강조, 그룹 색
    s.conditional_formatting.add(f"A{first}:AH{lastr}",
                                 FormulaRule(formula=[f'$AF{first}<>""'], fill=PatternFill("solid", fgColor="E2EFDA")))
    for txt, color in (("신규 전략", "C6E0B4"), ("확대", "BDD7EE"), ("방어", "F8CBAD"), ("육성", "EDEDED")):
        s.conditional_formatting.add(f"AE{first}:AE{lastr}", CellIsRule(operator="equal", formula=[f'"{txt}"'],
                                                                         fill=PatternFill("solid", fgColor=color)))
    widths = {"A": 5, "B": 18, "C": 12, "D": 13, "E": 11, "F": 9, "G": 28, "H": 30, "I": 12, "J": 12,
              "K": 7, "L": 7, "M": 7, "N": 30, "O": 30, "P": 22, "Q": 18}
    for col, w in widths.items():
        s.column_dimensions[col].width = w
    for j in range(18, 33):
        s.column_dimensions[get_column_letter(j)].width = 9
    s.column_dimensions["AG"].width = 34
    s.column_dimensions["AH"].width = 34
    s.row_dimensions[HR].height = 42
    s.freeze_panes = s.cell(row=first, column=3)
    s.auto_filter.ref = f"A{HR}:AH{lastr}"

    # ---------------- 요약 시트 ----------------
    y = wb.create_sheet("요약", 1)
    y["A1"] = "요약 — Top 10과 그룹 분포 (업체_점수표 수식 연동)"
    y["A1"].font = FT
    th = ["순위", "업체명", "산업", "권역", "대표 품목 (Lead)", "매력도", "승률", "종합", "공략 그룹", "매출 시점"]
    for j, h in enumerate(th, 1):
        y.cell(row=3, column=j, value=h)
    style_header(y, 3, len(th))
    src = {"업체명": "B", "산업": "D", "권역": "E", "대표 품목 (Lead)": "N", "매력도": "AA", "승률": "AB",
           "종합": "AC", "공략 그룹": "AE", "매출 시점": "Z"}
    rng = lambda col: f"업체_점수표!${col}${first}:${col}${lastr}"
    for k in range(1, 16):
        r = 3 + k
        y.cell(row=r, column=1, value=k)
        for j, h in enumerate(th[1:], 2):
            y.cell(row=r, column=j, value=f"=INDEX({rng(src[h])},MATCH($A{r},{rng('AD')},0))")
        for j in range(1, len(th) + 1):
            c = y.cell(row=r, column=j)
            c.font, c.border = F, BOX
            c.alignment = CEN if j in (1, 6, 7, 8, 9, 10) else WRAP
        for j in (6, 7, 8):
            y.cell(row=r, column=j).number_format = "0.0"
    y.conditional_formatting.add("A4:J18", FormulaRule(formula=["$A4<=안내!$B$29"], fill=PatternFill("solid", fgColor="E2EFDA")))
    y.cell(row=20, column=1, value="공략 그룹 분포").font = FB
    for j, h in enumerate(["그룹", "업체 수", "의미"], 1):
        y.cell(row=21, column=j, value=h)
    style_header(y, 21, 3)
    groups = [("방어", "기존 대형 고객, 점유 유지"), ("확대", "거래 있음, 품목·점유 확대"),
              ("신규 전략", "거래 없음, 매력도 높음 → 2027 신규 매출 핵심"), ("육성", "2028+ 또는 매력도 낮음 → 선별·평가")]
    for i, (gname, desc) in enumerate(groups):
        r = 22 + i
        y.cell(row=r, column=1, value=gname).font = F
        y.cell(row=r, column=2, value=f'=COUNTIF({rng("AE")},A{r})').font = F
        y.cell(row=r, column=3, value=desc).font = F
    y.cell(row=26, column=1, value="합계").font = FB
    y.cell(row=26, column=2, value="=SUM(B22:B25)").font = FB
    y.cell(row=28, column=1, value="권역별 후보 수 (방문 동선 계획용)").font = FB
    for j, h in enumerate(["권역 키워드", "업체 수", "Top N 수"], 1):
        y.cell(row=29, column=j, value=h)
    style_header(y, 29, 3)
    for i, reg in enumerate(["화성", "수원", "인천", "천안", "청주", "대전", "평택", "기타·원거리"]):
        r = 30 + i
        y.cell(row=r, column=1, value=reg).font = F
        if reg == "기타·원거리":
            y.cell(row=r, column=2, value=f"={n}-SUMPRODUCT(--(ISNUMBER(SEARCH(\"화성\",{rng('E')}))+ISNUMBER(SEARCH(\"수원\",{rng('E')}))+ISNUMBER(SEARCH(\"인천\",{rng('E')}))+ISNUMBER(SEARCH(\"천안\",{rng('E')}))+ISNUMBER(SEARCH(\"청주\",{rng('E')}))+ISNUMBER(SEARCH(\"대전\",{rng('E')}))+ISNUMBER(SEARCH(\"평택\",{rng('E')}))>0))")
            y.cell(row=r, column=3, value="")
        else:
            y.cell(row=r, column=2, value=f'=COUNTIF({rng("E")},"*"&A{r}&"*")')
            y.cell(row=r, column=3, value=f'=COUNTIFS({rng("E")},"*"&A{r}&"*",{rng("AF")},"Top*")')
        for j in (2, 3):
            y.cell(row=r, column=j).font = F
    y.cell(row=38, column=1, value="※ 권역은 업체마다 여러 곳일 수 있어 권역별 합계가 업체 수보다 클 수 있다.").font = F
    for col, w in {"A": 16, "B": 24, "C": 18, "D": 12, "E": 40, "F": 9, "G": 9, "H": 9, "I": 11, "J": 10}.items():
        y.column_dimensions[col].width = w

    # ---------------- 제품 검증 시트 ----------------
    p = wb.create_sheet("제품_검증")
    p["A1"] = "TPC 제품 라인업 검증표 — 홈페이지 확인 전 (2차 자료 기준)"
    p["A1"].font = FT
    p["A2"] = "tpcrobotics.com 접속이 이번 세션에서 막혀 공식 시리즈명·사양을 채우지 못했다. 노란 칸을 홈페이지·카탈로그로 채운 뒤 '대표/묶음 품목'을 고친다."
    p["A2"].font = F
    ph = ["구분", "제품군", "현재 근거 상태", "근거 자료", "홈페이지 시리즈·모델명", "주요 사양", "점수표 제안 사용 업체 수"]
    for j, h in enumerate(ph, 1):
        p.cell(row=4, column=j, value=h)
    style_header(p, 4, len(ph))
    # 점수표 대표·묶음 품목에서 검색할 키워드
    kw = {"공압 실린더": "실린더", "가이드 실린더": "가이드 실린더", "로터리 액추에이터": "로터리",
          "솔레노이드밸브": "솔레노이드밸브", "진공기기 (이젝터·패드)": "진공", "그리퍼 (에어척)": "그리퍼",
          "에어유닛 (FRL)": "에어유닛", "압력스위치": "압력스위치", "클린룸 기기": "클린 실린더",
          "위생형·내약품 공압": "위생형", "리니어모터 (코어형·코어리스·슬롯리스)": "리니어모터",
          "리니어 스테이지 / 갠트리 스테이지": "스테이지", "직교로봇": "직교로봇", "클린 리니어": "클린 리니어",
          "전동 액추에이터 / 리니어 로봇": "전동 액추에이터", "서보모터": "서보모터", "크로스롤러": "크로스롤러",
          "LM GUIDE (단품)": "LM", "BALL SCREW (단품)": "볼스크류", "휴머노이드 액추에이터 (회전3·직선3·핑거1)": "휴머노이드 액추에이터"}
    for i, (cat, prod, st, srcs) in enumerate(PRODUCTS):
        r = 5 + i
        for j, v in enumerate([cat, prod, st, srcs], 1):
            p.cell(row=r, column=j, value=v).font = F
        for j in (5, 6):
            p.cell(row=r, column=j).fill = YEL
        k = kw[prod]
        p.cell(row=r, column=7,
               value=f'=SUMPRODUCT(--((ISNUMBER(SEARCH("{k}",{rng("N")}))+ISNUMBER(SEARCH("{k}",{rng("O")})))>0))').font = F
        for j in range(1, 8):
            p.cell(row=r, column=j).border = BOX
            p.cell(row=r, column=j).alignment = WRAP
    for col, w in {"A": 8, "B": 36, "C": 26, "D": 30, "E": 30, "F": 30, "G": 14}.items():
        p.column_dimensions[col].width = w

    wb.move_sheet("안내", offset=-wb.index(wb["안내"]))
    for ws in wb.worksheets:
        ws.sheet_view.showGridLines = ws.title != "안내"
    wb.save(OUT)
    print(f"saved {OUT} ({n} companies, {len(rows)} DB rows)")


if __name__ == "__main__":
    main()
