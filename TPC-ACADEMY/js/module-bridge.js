/*
 * module-bridge.js — 모듈(iframe 안)과 셸(index.html) 사이의 연결.
 * 모듈 HTML <head> 끝에 한 줄로 들어간다 (tools/apply-module-bridge.py).
 * 셸 밖에서 모듈만 따로 열면 아무것도 하지 않는다.
 *  - 셸 → 모듈 : tpc:theme(테마), tpc:goto(섹션 이동)
 *  - 모듈 → 셸 : tpc:ready, tpc:section(현재 보이는 섹션), tpc:link(다른 모듈 링크), tpc:key(단축키)
 * postMessage를 쓰므로 file:// 로 열어도 동작한다.
 */
(function(){
  if (window.parent === window) return;
  var post = function(msg){ msg.source = 'tpc-module'; window.parent.postMessage(msg, '*'); };

  window.addEventListener('message', function(e){
    var d = e.data || {};
    if (d.source !== 'tpc-shell') return;
    if (d.type === 'tpc:theme') {
      if (d.theme === 'light' || d.theme === 'dark') document.documentElement.setAttribute('data-theme', d.theme);
      else document.documentElement.removeAttribute('data-theme');
    }
    if (d.type === 'tpc:goto' && d.id) {
      var t = document.getElementById(d.id);
      if (t) t.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  });

  // 다른 모듈로 가는 claude.ai 링크 → 셸이 오프라인 모듈로 연다 (링크 주소는 그대로 둔다)
  document.addEventListener('click', function(e){
    var a = e.target.closest && e.target.closest('a[href^="https://claude.ai/"]');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    post({ type: 'tpc:link', url: a.href });
  });

  document.addEventListener('keydown', function(e){
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); post({ type: 'tpc:key', key: e.key }); }
    if (e.key === '/' ) { e.preventDefault(); post({ type: 'tpc:key', key: '/' }); }
  });

  function watchSections(){
    var secs = [].slice.call(document.querySelectorAll('section[id]'));
    if (!secs.length || !('IntersectionObserver' in window)) return;
    var visible = {};
    var io = new IntersectionObserver(function(entries){
      entries.forEach(function(en){ visible[en.target.id] = en.isIntersecting ? en.boundingClientRect.top : undefined; });
      var best = null, bestTop = Infinity;
      secs.forEach(function(s){ var t = visible[s.id]; if (t !== undefined && Math.abs(t) < bestTop) { bestTop = Math.abs(t); best = s.id; } });
      if (best) post({ type: 'tpc:section', id: best });
    }, { rootMargin: '-10% 0px -60% 0px' });
    secs.forEach(function(s){ io.observe(s); });
  }

  function ready(){ post({ type: 'tpc:ready', title: document.title }); watchSections(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();
})();
