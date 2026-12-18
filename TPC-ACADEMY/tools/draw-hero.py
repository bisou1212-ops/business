#!/usr/bin/env python3
"""히어로 이미지 assets/images/hero-automation.svg 를 그린다 (자동화 셀 정면도 + TPC 부품 위치 표기)."""
import math, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W, H = 1200, 860
L = 'rgba(255,255,255,.78)'; L2 = 'rgba(255,255,255,.42)'; L3 = 'rgba(255,255,255,.16)'
O = '#E8711A'; OF = 'rgba(232,113,26,.18)'
o = []
a = o.append
a(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" role="img" aria-labelledby="t d">')
a('<title id="t">자동화 셀 부품 위치 도면</title><desc id="d">컨베이어, 갠트리, 공압 실린더, 진공 패드, 밸브 매니폴드, 센서, 6축 로봇으로 이루어진 자동화 셀의 정면도. TPC 부품 위치를 P·V·M·R·S 기호로 표시.</desc>')
a('<defs><pattern id="g" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="rgba(255,255,255,.05)" stroke-width="1"/></pattern>'
  '<pattern id="g5" width="120" height="120" patternUnits="userSpaceOnUse"><path d="M120 0H0V120" fill="none" stroke="rgba(255,255,255,.07)" stroke-width="1"/></pattern></defs>')
a(f'<rect width="{W}" height="{H}" fill="url(#g)"/><rect width="{W}" height="{H}" fill="url(#g5)"/>')
a(f'<g fill="none" stroke="{L}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" font-family="Pretendard TPC, Pretendard, Apple SD Gothic Neo, Malgun Gothic, sans-serif">')

# 바닥
a(f'<path d="M40 760H1160" stroke="{L}" stroke-width="2"/>')
for x in range(48, 1160, 18): a(f'<path d="M{x} 760l-10 12" stroke="{L3}"/>')

# 갠트리 기둥·빔 (뒤)
for x in (200, 640):
    a(f'<rect x="{x}" y="210" width="22" height="550" stroke="{L2}"/>')
    a(f'<rect x="{x-14}" y="748" width="50" height="12" stroke="{L2}"/>')
a(f'<rect x="176" y="168" width="510" height="44" rx="3"/>')
a(f'<path d="M190 190H672" stroke="{L3}"/>')
a(f'<path d="M190 218H672" stroke="{L}"/><path d="M190 224H672" stroke="{L2}"/>')  # LM 레일
for x in range(200, 672, 40): a(f'<circle cx="{x}" cy="190" r="3" stroke="{L3}"/>')
# 서보 모터 (빔 끝)
a(f'<rect x="686" y="172" width="46" height="36" rx="3" fill="{OF}" stroke="{O}"/><path d="M732 182h12v16h-12" stroke="{O}"/>')

# 캐리지 (M1)
a(f'<rect x="372" y="226" width="96" height="30" rx="3" fill="{OF}" stroke="{O}" stroke-width="2"/>')
a(f'<path d="M380 241h80" stroke="{O}" stroke-dasharray="3 5"/>')
# 실린더 (P1)
a(f'<rect x="402" y="256" width="36" height="112" rx="4" fill="{OF}" stroke="{O}" stroke-width="2"/>')
a(f'<path d="M402 272h36M402 352h36" stroke="{O}"/>')
for y in (280, 344): a(f'<circle cx="446" cy="{y}" r="4" stroke="{O}"/>')
a(f'<rect x="415" y="368" width="10" height="70" fill="rgba(255,255,255,.08)"/>')
# 진공 패드 (V1)
a(f'<rect x="392" y="438" width="56" height="10" rx="2"/>')
for x in (398, 426):
    a(f'<path d="M{x+2} 448h12l4 14h-20z" fill="{OF}" stroke="{O}" stroke-width="2"/>')
a(f'<path d="M448 443c22 0 26-40 26-80" stroke="{O}" stroke-dasharray="2 4"/>')
# 흡착된 셀
a(f'<rect x="398" y="462" width="44" height="40" rx="3" stroke="{L}"/><path d="M406 470h28M406 478h28" stroke="{L3}"/>')
a(f'<path d="M420 506v20" stroke="{L2}" stroke-dasharray="2 4"/><path d="M414 520l6 8 6-8" stroke="{L2}"/>')

# 공압 배관 (매니폴드 → 실린더 포트)
a(f'<path d="M332 612V520c0-40 30-50 60-70 30-20 40-60 54-104" stroke="{O}" stroke-opacity=".8"/>')
a(f'<path d="M352 612V530c0-36 26-48 48-62 24-16 40-60 46-188" stroke="{O}" stroke-opacity=".55"/>')

# 컨베이어
a(f'<path d="M104 558H736M104 586H736"/>')
a(f'<path d="M104 558a14 14 0 0 0 0 28M736 558a14 14 0 0 1 0 28"/>')
for x in (104, 736): a(f'<circle cx="{x}" cy="572" r="8" stroke="{L2}"/>')
for x in range(140, 720, 36): a(f'<circle cx="{x}" cy="572" r="9" stroke="{L3}"/>')
for x in (124, 408, 692):
    a(f'<rect x="{x}" y="586" width="18" height="174" stroke="{L2}"/>')
a(f'<path d="M142 700L408 620M426 620L692 700" stroke="{L3}"/>')
# 트레이·셀
for i, x in enumerate((140, 266, 392, 518, 644)):
    a(f'<rect x="{x}" y="538" width="96" height="20" rx="2" stroke="{L}"/>')
    for k in range(3):
        if i == 2 and k == 1: 
            a(f'<rect x="{x+8+k*28}" y="502" width="24" height="36" rx="3" stroke="{L3}" stroke-dasharray="3 4"/>'); continue
        a(f'<rect x="{x+8+k*28}" y="502" width="24" height="36" rx="3" stroke="{L2}"/>')
        a(f'<path d="M{x+14+k*28} 502v-4h12v4" stroke="{L2}"/>')
# 이동 방향
a(f'<path d="M160 620h70" stroke="{L2}"/><path d="M222 614l8 6-8 6" stroke="{L2}"/>')

# 밸브 매니폴드 (P2)
a(f'<rect x="296" y="612" width="132" height="40" rx="3" fill="{OF}" stroke="{O}" stroke-width="2"/>')
for k in range(4):
    x = 304 + k*30
    a(f'<rect x="{x}" y="596" width="24" height="16" rx="2" stroke="{O}"/><path d="M{x+6} 604h12" stroke="{O}"/>')
a(f'<path d="M296 640h-40v80" stroke="{O}" stroke-opacity=".6"/>')
# FRL (P3)
a(f'<rect x="236" y="720" width="40" height="34" rx="4" stroke="{O}" fill="{OF}"/><circle cx="256" cy="730" r="6" stroke="{O}"/>')

# 센서 (S1) + 광축
a(f'<rect x="586" y="488" width="22" height="30" rx="3" stroke="{L}" fill="rgba(255,255,255,.06)"/>')
a(f'<path d="M586 503H520" stroke="{O}" stroke-dasharray="4 5"/><circle cx="514" cy="503" r="4" stroke="{L2}"/>')

# 6축 로봇 (R1)
def seg(x1, y1, x2, y2, w, extra=''):
    ang = math.degrees(math.atan2(y2-y1, x2-x1)); ln = math.hypot(x2-x1, y2-y1)
    a(f'<rect x="0" y="{-w/2}" width="{ln:.1f}" height="{w}" rx="{w/2}" transform="translate({x1} {y1}) rotate({ang:.2f})" {extra}/>')
a(f'<rect x="860" y="690" width="84" height="70" rx="3"/><path d="M860 712h84" stroke="{L3}"/>')
a(f'<rect x="846" y="660" width="112" height="30" rx="6"/>')
sx, sy = 902, 626; ex, ey = 990, 436; wx, wy = 826, 372
seg(sx, sy, ex, ey, 60, 'fill="rgba(255,255,255,.04)"')
seg(ex, ey, wx, wy, 42, 'fill="rgba(255,255,255,.04)"')
for (x, y, r) in ((sx, sy, 36), (ex, ey, 28), (wx, wy, 18)):
    a(f'<circle cx="{x}" cy="{y}" r="{r}" fill="#0B1F3A"/><circle cx="{x}" cy="{y}" r="{r*0.45:.1f}" stroke="{L2}"/>')
# 공압 그리퍼 (P4)
a(f'<rect x="808" y="390" width="36" height="26" rx="3" fill="{OF}" stroke="{O}" stroke-width="2"/>')
a(f'<path d="M812 416v22h8v-12M840 416v22h-8v-12" stroke="{O}" stroke-width="2"/>')
a(f'<path d="M904 690c30-10 40-60 60-110" stroke="{L3}"/>')

# 치수선
def dim_h(x1, x2, y, label):
    a(f'<path d="M{x1} {y}H{x2}M{x1} {y-8}v16M{x2} {y-8}v16" stroke="{L2}"/>')
    a(f'<path d="M{x1} {y}l10-4v8zM{x2} {y}l-10-4v8z" fill="{L2}" stroke="none"/>')
    a(f'<text x="{(x1+x2)/2}" y="{y-8}" fill="{L}" stroke="none" font-size="14" text-anchor="middle" letter-spacing="1">{label}</text>')
def dim_v(x, y1, y2, label):
    a(f'<path d="M{x} {y1}V{y2}M{x-8} {y1}h16M{x-8} {y2}h16" stroke="{L2}"/>')
    a(f'<path d="M{x} {y1}l-4 10h8zM{x} {y2}l-4-10h8z" fill="{L2}" stroke="none"/>')
    a(f'<text x="{x-10}" y="{(y1+y2)/2}" fill="{L}" stroke="none" font-size="14" text-anchor="middle" letter-spacing="1" transform="rotate(-90 {x-10} {(y1+y2)/2})">{label}</text>')
dim_h(90, 750, 800, '2,400')
dim_v(60, 168, 760, '1,850')
dim_h(402, 438, 150, 'ø32')

# 부품 기호 (리더선 + 원형 라벨)
def callout(px, py, lx, ly, code, name, tpc=True):
    c = O if tpc else L
    a(f'<circle cx="{px}" cy="{py}" r="3.5" fill="{c}" stroke="none"/>')
    a(f'<path d="M{px} {py}L{lx} {ly}" stroke="{c}" stroke-opacity=".9"/>')
    a(f'<circle cx="{lx}" cy="{ly}" r="19" fill="#0B1F3A" stroke="{c}" stroke-width="2"/>')
    a(f'<text x="{lx}" y="{ly+5}" fill="{c}" stroke="none" font-size="14" font-weight="700" text-anchor="middle">{code}</text>')
    ax = lx + (28 if lx >= px else -28)
    a(f'<text x="{ax}" y="{ly+5}" fill="rgba(255,255,255,.86)" stroke="none" font-size="14" text-anchor="{"start" if lx >= px else "end"}">{name}</text>')
callout(468, 241, 560, 110, 'M1', 'LM 가이드 · 서보 축')
callout(438, 300, 540, 330, 'P1', '가이드 실린더')
callout(426, 456, 300, 420, 'V1', '진공 패드 · 이젝터', )
callout(428, 640, 520, 700, 'P2', '밸브 매니폴드')
callout(256, 737, 120, 690, 'P3', 'FRL 유닛')
callout(598, 488, 690, 430, 'S1', '광전 센서', tpc=False)
callout(844, 403, 1020, 300, 'P4', '공압 그리퍼')
callout(958, 470, 1060, 560, 'R1', '6축 로봇')

# 도면 표제란
a(f'<rect x="830" y="778" width="330" height="70" stroke="{L2}"/><path d="M830 802H1160M1000 802V848" stroke="{L2}"/>')
a(f'<text x="842" y="795" fill="{L}" stroke="none" font-size="12" letter-spacing="2">TPC ACADEMY · DRAWING 01</text>')
a(f'<text x="842" y="830" fill="#FFFFFF" stroke="none" font-size="15" font-weight="700">AUTOMATION CELL</text>')
a(f'<text x="1012" y="822" fill="{L}" stroke="none" font-size="11">P 공압 · V 진공 · M 모션</text>')
a(f'<text x="1012" y="840" fill="{L}" stroke="none" font-size="11">R 로봇 · S 센서</text>')
a('</g></svg>')
p = os.path.join(ROOT, 'assets', 'images', 'hero-automation.svg')
open(p, 'w', encoding='utf-8').write('\n'.join(o))
print(p, os.path.getsize(p))
