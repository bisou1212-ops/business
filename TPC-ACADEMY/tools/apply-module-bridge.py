#!/usr/bin/env python3
"""
모듈 71개의 첫 </head> 바로 앞에 테마·연결 조각을 넣거나(기본) 뺀다(--remove).
조각은 <!--tpc-bridge--> … <!--/tpc-bridge--> 표시 사이에 있어, 정확히 그 부분만 지울 수 있다.
verify-data.py 는 이 조각을 빼고 원문과 비교한다.
"""
import glob, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SNIP = ('<!--tpc-bridge--><link rel="stylesheet" href="../../css/module-theme.css">'
        '<script src="../../js/module-bridge.js" defer></script><!--/tpc-bridge-->')
PAT = re.compile(r'<!--tpc-bridge-->.*?<!--/tpc-bridge-->', re.S)
remove = '--remove' in sys.argv
n = 0
for p in sorted(glob.glob(os.path.join(ROOT, 'data', 'modules', '*.html'))):
    s = open(p, encoding='utf-8').read()
    clean = PAT.sub('', s)
    out = clean if remove else clean.replace('</head>', SNIP + '</head>', 1)
    assert remove or '</head>' in clean, p
    if out != s:
        open(p, 'w', encoding='utf-8').write(out); n += 1
print(('removed from' if remove else 'applied to'), n, 'files')
