#!/usr/bin/env python3
"""
보존 검증 (DEVELOPMENT_PLAN 0단계). 원본 오프라인 HTML과 비교한 기준선 지문을 확인한다.
  python3 tools/verify-data.py                    기준선 지문으로 검사
  python3 tools/verify-data.py --original 원본.html  원본 파일과 직접 비교도 함께
실패하면 종료 코드 1.
"""
import base64, glob, hashlib, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = {'nav': 'cf909ec2ff2e0188', 'urls': 'de5bde9c570a4013', 'data': 'ab6c7433a5666e37'}
ORDER = ('MAP M0 M1 M2 M3 M4 M5 M6 M7 M8 M9 M10 M11 D0 D1 D2 D3 D4 D5 D6 D7 B0 B1 B2 B3 B4 B5 B6 B7 '
         'P0 P1 P2 P3 P4 P5 R0 R1 R2 R3 R4 R5 A0 A1 A2 A3 A4 A5 L0 L1 L2 L3 L4 G0 G1 G2 G3 G4 G5 '
         'F0 F1 F2 F3 F4 N0 N1 N2 N3 N4 H1 H2 HQ').split()
sha = lambda b: hashlib.sha256(b).hexdigest()[:16]
fails = []
def check(name, ok, detail=''):
    print(('PASS' if ok else 'FAIL'), name, detail)
    if not ok: fails.append(name)

def normalize_module(s):
    """허용된 변경(폰트 줄, 브리지 조각)을 원래 모습으로 되돌린다."""
    s = re.sub(r'<!--tpc-bridge-->.*?<!--/tpc-bridge-->', '', s, flags=re.S)
    return re.sub(r'<style id="tpc-font">.*?</style>', '<style id="tpc-font"></style>', s, count=1, flags=re.S)

# 1. NAV
src = open(os.path.join(ROOT, 'data', 'curriculum.js'), encoding='utf-8').read()
groups = json.loads(re.search(r'groups: (\[.*\])\n\};', src, re.S).group(1))
nav = [{k: v for k, v in g.items() if k != 'key'} for g in groups]
items = [i for g in nav for i in g['items']]
check('NAV 그룹 13', len(nav) == 13, len(nav))
check('NAV 모듈 71', len(items) == 71, len(items))
check('NAV 순서', [i['code'] for i in items] == ORDER)
check('NAV 지문', sha(json.dumps(nav, ensure_ascii=False, sort_keys=True).encode()) == BASE['nav'])
urls = sorted(i['url'] for i in items if i['url'])
check('URL 70 (중복 없음)', len(urls) == 70 == len(set(urls)), len(urls))
check('URL 지문', sha('\n'.join(urls).encode()) == BASE['urls'])

# 2. DATA (모듈 본문)
files = sorted(os.path.basename(p)[:-5] for p in glob.glob(os.path.join(ROOT, 'data', 'modules', '*.html')))
check('모듈 파일 71', sorted(files) == sorted(ORDER), len(files))
h = hashlib.sha256(); mods = {}
for c in sorted(ORDER):
    mods[c] = normalize_module(open(os.path.join(ROOT, 'data', 'modules', c + '.html'), encoding='utf-8').read())
    h.update(mods[c].encode())
check('DATA 지문 (허용 변경 제외)', h.hexdigest()[:16] == BASE['data'])

# 3. 본사 요청
check('본사 요청 29건', len(re.findall(r'<tr>\s*<td>\d+</td>', mods['HQ'])) == 29)

# 4. 파생 데이터와 NAV 일치
ind = open(os.path.join(ROOT, 'data', 'industries.js'), encoding='utf-8').read()
I = json.loads(ind[ind.index('TPC.industries = ') + 17:].rstrip().rstrip(';'))
steps = {g['step']: [i['code'] for i in g['items']] for g in nav}
ok = all(sorted(c for v in x['roles'].values() for c in v) == sorted(steps['STEP %d' % x['step']]) for x in I['industries'])
check('산업 데이터 ↔ NAV', ok and len(I['industries']) == 10)

# 5. (선택) 원본 파일과 직접 비교
if '--original' in sys.argv:
    o = open(sys.argv[sys.argv.index('--original') + 1], encoding='utf-8').read().split('\n')
    onav = json.loads(next(l for l in o if l.startswith('const NAV='))[10:].rstrip(';'))
    odata = json.loads(next(l for l in o if l.startswith('const DATA='))[11:].rstrip(';'))
    check('원본 NAV == 현재 NAV', onav == nav)
    bad = [c for c in odata if base64.b64decode(odata[c]).decode() != mods.get(c)]
    check('원본 DATA == 현재 모듈 71개', not bad and len(odata) == 71, bad[:5])

print('\n결과:', '실패 ' + str(len(fails)) + '건' if fails else '모두 통과')
sys.exit(1 if fails else 0)
