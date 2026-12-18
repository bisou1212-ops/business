#!/usr/bin/env python3
"""
모듈 원문(data/modules/*.html)에서 셸 화면용 데이터 파일 3개를 만든다.
  data/industries.js   MAP 모듈의 const D 복제 + 학습 경로 역할(roles) + A–E 등급 정의
  data/module-meta.js  모듈별 제목·소개·요약표·목차·학습목표, 본사 요청(HQ) 표
  data/search-index.js 본문 검색 색인 (소제목·목차 항목)
원문과 data/curriculum.js 는 읽기만 한다.
실행:  python3 tools/build-data.py      (TPC-ACADEMY 폴더 기준 상대경로 자동 처리)
"""
import json, os, re, html

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOD = os.path.join(ROOT, 'data', 'modules')

def read(p): return open(p, encoding='utf-8').read()
def text(s):
    s = re.sub(r'<(script|style)[^>]*>.*?</\1>', ' ', s, flags=re.S)
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', s))).strip()

def load_curriculum():
    s = read(os.path.join(ROOT, 'data', 'curriculum.js'))
    return json.loads(re.search(r'groups: (\[.*\])\n\};', s, re.S).group(1))

groups = load_curriculum()
items = [dict(it, step=g['step']) for g in groups for it in g['items']]
codes = [it['code'] for it in items]

# ---------------------------------------------------------------- industries
D = json.loads(re.search(r'const D = (\{.*?\});\n', read(os.path.join(MOD, 'MAP.html')), re.S).group(1))

# 학습 경로 역할 — IA_STRUCTURE §5.2 (모듈 제목 기준 초안, NAV는 바꾸지 않음)
ROLES = [
    ('map',    '산업 지도'),
    ('market', '시장·제품·공정'),
    ('equip',  '장비 해부'),
    ('tpc',    '자동화·TPC·경쟁'),
    ('maker',  'Maker·고객·투자'),
    ('final',  '종합'),
]
ROLE_OF = {
    'semi': {'map':['M0'],'market':['M1','M2','M3'],'equip':['M4','M5','M6'],'tpc':['M7','M8'],'maker':['M9'],'final':['M10','M11']},
    'disp': {'map':['D0'],'market':['D1','D2','D3'],'equip':['D4'],'tpc':['D5'],'maker':['D6'],'final':['D7']},
    'batt': {'map':['B0'],'market':['B1'],'equip':['B2','B3','B4'],'tpc':['B5'],'maker':['B6'],'final':['B7']},
    'pcb':  {'map':['P0'],'market':['P1'],'equip':['P2'],'tpc':['P3'],'maker':['P4'],'final':['P5']},
    'fa':   {'map':['R0'],'market':['R1'],'equip':['R2','R3'],'tpc':['R4'],'maker':[],'final':['R5']},
    'auto': {'map':['A0'],'market':['A1'],'equip':['A2'],'tpc':['A3'],'maker':['A4'],'final':['A5']},
    'logi': {'map':['L0'],'market':[],'equip':['L1'],'tpc':['L2'],'maker':['L3'],'final':['L4']},
    'mach': {'map':['G0'],'market':['G1'],'equip':['G2'],'tpc':['G3'],'maker':['G4'],'final':['G5']},
    'food': {'map':['F0'],'market':['F1'],'equip':['F2'],'tpc':['F3'],'maker':[],'final':['F4']},
    'ener': {'map':['N0'],'market':[],'equip':['N1'],'tpc':['N2'],'maker':['N3'],'final':['N4']},
}
# 등급 정의 — MAP 모듈 원문
GRADES = [['A','직접 적용 가능'],['B','구조상 가능성 있음'],['C','추가 사양 검토'],['D','가능성 낮음'],['E','적용 불가']]
GRADE_NOTE = text(re.search(r'(이 지도는 지식 구조의 뼈대입니다.*?표시합니다\.)', text(read(os.path.join(MOD,'MAP.html')))).group(1))

step_codes = {g['step']: [i['code'] for i in g['items']] for g in groups}
for ind in D['industries']:
    ind['roles'] = ROLE_OF[ind['id']]
    ind['codes'] = step_codes['STEP %d' % ind['step']]
    assigned = sorted(c for v in ind['roles'].values() for c in v)
    assert assigned == sorted(ind['codes']), (ind['id'], assigned, ind['codes'])

industries = {
    'source': 'data/modules/MAP.html (const D) — 2026-12-16',
    'layers': D['layers'], 'industries': D['industries'], 'common': D['common'],
    'semiModules': D['semiModules'], 'roles': ROLES, 'grades': GRADES, 'gradeNote': GRADE_NOTE,
}

# ---------------------------------------------------------------- module meta
meta = {}
search = []
for it in items:
    c = it['code']
    h = read(os.path.join(MOD, c + '.html'))
    m = {}
    t = re.search(r'<h1[^>]*>(.*?)</h1>', h, re.S)
    m['h1'] = text(t.group(1)) if t else it['title']
    t = re.search(r'<p class="lede"[^>]*>(.*?)</p>', h, re.S)
    m['lede'] = text(t.group(1)) if t else ''
    tb = re.search(r'<dl class="tblock"[^>]*>(.*?)</dl>', h, re.S)
    m['facts'] = []
    if tb:
        for dt, dd in re.findall(r'<dt[^>]*>(.*?)</dt>\s*<dd[^>]*>(.*?)</dd>', tb.group(1), re.S):
            m['facts'].append([text(dt), text(dd)])
    toc = re.search(r'<nav class="toc".*?</nav>', h, re.S)
    m['toc'] = []
    if toc:
        for mm in re.finditer(r'<div class="grp">(.*?)</div>|<a href="#([^"]+)"[^>]*>(.*?)</a>', toc.group(0), re.S):
            if mm.group(1) is not None:
                m['toc'].append({'group': text(mm.group(1))})
            else:
                num = re.match(r'\s*<span[^>]*>(.*?)</span>', mm.group(3), re.S)
                label = text(re.sub(r'^\s*<span[^>]*>.*?</span>', '', mm.group(3), count=1, flags=re.S))
                m['toc'].append({'id': mm.group(2), 'n': text(num.group(1)) if num else '', 'label': label})
    g = re.search(r'<ul class="goals"[^>]*>(.*?)</ul>', h, re.S) or re.search(r'class="goals"[^>]*>.*?<ul[^>]*>(.*?)</ul>', h, re.S)
    m['goals'] = [text(x) for x in re.findall(r'<li[^>]*>(.*?)</li>', g.group(1), re.S)] if g else []
    meta[c] = m

    # 검색 색인: 섹션 id 별 h2/h3 + 목차 항목
    entries = []
    for sec in re.finditer(r'<section[^>]*id="([^"]+)"[^>]*>(.*?)</section>', h, re.S):
        for hx in re.findall(r'<h[23][^>]*>(.*?)</h[23]>', sec.group(2), re.S):
            s = text(hx)
            if s and len(s) < 120: entries.append([sec.group(1), s])
    for e in m['toc']:
        if 'id' in e and [e['id'], e['label']] not in entries: entries.append([e['id'], e['label']])
    # 용어 카드: <div class="term"><b>용어</b><span class="en">ENGLISH</span>
    words = []
    for b, en in re.findall(r'class="term"[^>]*>\s*<b>(.*?)</b>\s*(?:<span class="en">(.*?)</span>)?', h, re.S):
        w = text(b) + (' ' + text(en) if en else '')
        if w not in words: words.append(w)
    search.append({'c': c, 'e': entries, 't': words})

# HQ 표
hq = read(os.path.join(MOD, 'HQ.html'))
hq_rows = []
for sec in re.finditer(r'<h2>(.*?)</h2>\s*<table>(.*?)</table>', hq, re.S):
    title = text(sec.group(1))
    heads = [text(x) for x in re.findall(r'<th[^>]*>(.*?)</th>', sec.group(2), re.S)]
    first = re.search(r'\(([A-Z])\d', title)
    for tr in re.findall(r'<tr>(.*?)</tr>', re.search(r'<tbody>(.*?)</tbody>', sec.group(2), re.S).group(1), re.S):
        cells = [text(x) for x in re.findall(r'<td[^>]*>(.*?)</td>', tr, re.S)]
        row = dict(zip(heads, cells))
        hq_rows.append({'no': int(row['#']), 'section': title, 'prefix': first.group(1) if first else '',
                        'request': row.get('요청', ''), 'why': row.get('왜 필요한가', ''),
                        'modules': re.findall(r'\b[A-Z]{1,3}\d{0,2}\b', row.get('관련 모듈', '')),
                        'status': row.get('상태', '')})
assert len(hq_rows) == 29, len(hq_rows)

def write_js(name, var, obj, note):
    p = os.path.join(ROOT, 'data', name)
    body = json.dumps(obj, ensure_ascii=False, separators=(',', ':'))
    open(p, 'w', encoding='utf-8').write(
        f'/* {note}\n * 자동 생성 파일 — 직접 고치지 말고 tools/build-data.py 를 다시 실행하세요. */\n'
        f'window.TPC = window.TPC || {{}};\nTPC.{var} = {body};\n')
    return os.path.getsize(p)

print('industries.js', write_js('industries.js', 'industries', industries, 'MAP 모듈 데이터 복제 + 학습 경로 역할'))
print('module-meta.js', write_js('module-meta.js', 'meta', {'modules': meta, 'hq': hq_rows}, '모듈 요약 정보와 본사 요청 표'))
print('search-index.js', write_js('search-index.js', 'searchIndex', search, '본문 검색 색인 (소제목·목차·용어)'))
