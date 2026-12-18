/*
 * router.js — 주소(#…)와 화면 연결.
 *  #/  #/industry/<id>  #/common  #/modules?…  #/search?q=…   → 페이지
 *  #M5  #M5/eq2                                               → 모듈 화면 (기존 주소 그대로)
 */
(function(){
  const routes = [];
  const R = TPC.router = {
    add(pattern, handler){ routes.push({ pattern, handler }); },
    parse(hash){
      const h = decodeURIComponent((hash || '').replace(/^#/, ''));
      if (!h || h === '/') return { page: 'home', params: {} };
      if (h.startsWith('/')) {
        const [path, qs] = h.slice(1).split('?');
        const parts = path.split('/').filter(Boolean);
        const params = Object.fromEntries(new URLSearchParams(qs || ''));
        return { page: parts[0] || 'home', id: parts[1], params };
      }
      const [code, section] = h.split('/');
      return { page: 'module', id: code, section, params: {} };
    },
    /** 페이지 주소 만들기 */
    href(page, id, params){
      if (page === 'module') return '#' + id;
      let s = '#/' + (page === 'home' ? '' : page) + (id ? '/' + id : '');
      const q = params && new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
      return s + (q ? '?' + q : '');
    },
    go(hash, replace){
      if (location.hash === hash) { R.resolve(); return; }
      if (replace) { history.replaceState(null, '', hash); R.resolve(); }
      else location.hash = hash;
    },
    current: null,
    resolve(){
      // 페이지 안 앵커(#main 같은 소문자 id)는 화면 전환이 아니다: 그 요소로 이동하고 주소는 되돌린다.
      const raw = decodeURIComponent(location.hash.slice(1));
      const el = /^[a-z][\w-]*$/.test(raw) && document.getElementById(raw);
      if (el) {
        history.replaceState(null, '', R.lastHash || '#/');
        el.setAttribute('tabindex', '-1'); el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'start' });
        if (R.current) return;
      }
      R.lastHash = location.hash || '#/';
      const r = R.parse(location.hash);
      R.current = r;
      const hit = routes.find(x => x.pattern === r.page) || routes.find(x => x.pattern === '*');
      hit.handler(r);
    },
    start(){ window.addEventListener('hashchange', R.resolve); R.resolve(); },
  };
})();
