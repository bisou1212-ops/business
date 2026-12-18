#!/usr/bin/env python3
"""build-offline.py — 사이트 전체를 HTML 파일 하나로 묶는다 (원본 오프라인판과 같은 형태).

  python3 tools/build-offline.py [출력 경로]
  기본 출력: dist/TPC_기술영업_아카데미_오프라인.html

CSS·JS·이미지·글꼴·모듈 71개를 모두 한 파일에 넣는다. 인터넷 없이 더블클릭으로 열린다.
폴더판(index.html)은 바꾸지 않는다. 모듈 본문은 문자열로 그대로 들어가므로 내용은 폴더판과 같다.
"""
import base64, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'dist', 'TPC_기술영업_아카데미_오프라인.html')

def read(p, mode='r'):
    with open(os.path.join(ROOT, p), mode, **({} if 'b' in mode else {'encoding': 'utf-8'})) as f:
        return f.read()

def data_uri(p, mime):
    return 'data:%s;base64,%s' % (mime, base64.b64encode(read(p, 'rb')).decode())

def js_string(s):
    # <script> 안에 안전하게: </script> 와 <!-- 가 끝을 만들지 않도록
    return json.dumps(s, ensure_ascii=False).replace('</', '<\\/').replace('<!--', '<\\!--')

html = read('index.html')
font = data_uri('assets/fonts/PretendardTPC.woff2', 'font/woff2')

# 1) CSS 링크 → <style>
def css(m):
    c = read(m.group(1)).replace('url("../assets/fonts/PretendardTPC.woff2")', 'url("%s")' % font)
    return '<style>/* %s */\n%s</style>' % (m.group(1), c)
html, n_css = re.subn(r'<link rel="stylesheet" href="([^"]+)">', css, html)

# 2) 파비콘
html = html.replace('href="assets/icons/favicon.svg"', 'href="%s"' % data_uri('assets/icons/favicon.svg', 'image/svg+xml'))

# 3) 모듈 묶음 (모듈 코드는 NAV에서)
codes = re.findall(r'"code"\s*:\s*"([^"]+)"', read('data/curriculum.js'))
assert len(codes) == len(set(codes)) == len(os.listdir(os.path.join(ROOT, 'data', 'modules'))), len(codes)
modules = {c: read('data/modules/%s.html' % c) for c in codes}
bundle = ('<script>window.TPC_BUNDLE={font:%s,theme:%s,bridge:%s,modules:{%s}};</script>\n' % (
    js_string(font), js_string(read('css/module-theme.css')), js_string(read('js/module-bridge.js')),
    ','.join('%s:%s' % (json.dumps(c), js_string(h)) for c, h in modules.items())))

# 4) 스크립트 → 인라인 (첫 스크립트 앞에 묶음)
hero = data_uri('assets/images/hero-automation.svg', 'image/svg+xml')
first = [True]
def js(m):
    c = read(m.group(1)).replace('src="assets/images/hero-automation.svg"', 'src="%s"' % hero)
    assert '</script' not in c, m.group(1)
    pre = bundle if first[0] else ''
    first[0] = False
    return '%s<script>/* %s */\n%s</script>' % (pre, m.group(1), c)
html, n_js = re.subn(r'<script src="([^"]+)"></script>', js, html)

html = html.replace('모듈 파일은 data/modules/ 폴더에서 바로 열 수도 있습니다.', '')
assert 'href="css/' not in html and 'src="js/' not in html and 'src="data/' not in html
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w', encoding='utf-8') as f:
    f.write(html)
print('CSS %d · JS %d · 모듈 %d → %s (%.1f MB)' % (n_css, n_js, len(modules), OUT, os.path.getsize(OUT) / 1e6))
