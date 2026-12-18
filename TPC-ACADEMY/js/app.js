/*
 * app.js — 시작점. 주소에 맞는 화면을 그리고, 화면 전환·스크롤 등장·단축키·모듈 메시지를 연결한다.
 * 불러오는 순서는 index.html 하단 주석 참고.
 */
(function(){
  const { html, render, $, $$ } = TPC.dom, D = TPC.data, P = TPC.pages, nav = TPC.navigation, href = TPC.router.href;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let active = null, io = null;

  /* ---------- 스크롤 등장 ---------- */
  function reveal(){
    if (io) io.disconnect();
    const els = $$('#view .reveal');
    if (reduce.matches || !('IntersectionObserver' in window)) { els.forEach(e => e.classList.add('in')); return; }
    io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
    els.forEach(e => io.observe(e));
  }

  /* ---------- 산업 페이지 안 섹션 표시 ---------- */
  let spy = null;
  function localSpy(){
    if (spy) { spy.disconnect(); spy = null; }
    const links = $$('.local-nav a');
    if (!links.length) return;
    spy = new IntersectionObserver(es => es.forEach(e => {
      if (!e.isIntersecting) return;
      links.forEach(a => { const on = a.dataset.scroll === e.target.id; a.classList.toggle('is-current', on); on ? a.setAttribute('aria-current', 'location') : a.removeAttribute('aria-current'); });
      const a = links.find(x => x.dataset.scroll === e.target.id); a && a.scrollIntoView({ block: 'nearest', inline: 'center' });
    }), { rootMargin: '-35% 0px -60% 0px' });
    $$('.ind-sec').forEach(s => spy.observe(s));
  }

  /* ---------- 화면 그리기 ---------- */
  function show(r){
    let page = P[r.page];
    if (!page || (page.exists && !page.exists(r))) { notFound(r); return; }
    const mode = r.page === 'module' ? (store().get('rail') ? 'rail' : 'open') : (r.page === 'industry' || r.page === 'common') ? 'open' : 'hidden';
    const same = active === r.page && page.keepsView && page.keepsView();

    if (!same) {
      if (active && P[active] && P[active].unmount) P[active].unmount();
      const view = $('#view');
      document.body.dataset.page = r.page;
      render(view, page.render(r));
      if (!reduce.matches) { view.classList.remove('view-enter'); void view.offsetWidth; view.classList.add('view-enter'); }
      window.scrollTo(0, 0);
      reveal(); localSpy();
    }
    active = r.page;
    if (page.mount) page.mount(r);
    nav.update({ page: r.page, mode, code: r.page === 'module' ? r.id : null, indId: r.page === 'industry' ? r.id : null });
    document.title = page.title(r);
    if (!same) { const h = $('#view h1'); if (h && document.activeElement !== $('#spInput')) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); } }
  }

  function notFound(r){
    if (active && P[active] && P[active].unmount) P[active].unmount();
    active = 'notfound';
    document.body.dataset.page = 'notfound';
    render($('#view'), html`<div class="wrap page-body notfound"><p class="eyebrow">NOT FOUND</p><h1 class="page-title-dark">찾을 수 없는 주소입니다</h1>
      <p class="page-lede-dark">‘${location.hash}’에 해당하는 화면이나 모듈이 없습니다.</p>
      <p><a class="btn btn-primary" href="#/">홈으로</a> <a class="btn btn-secondary" href="${href('search', null, { q: r.id || '' })}">검색하기</a></p></div>`);
    nav.update({ page: 'notfound', mode: 'hidden', code: null, indId: null });
    document.title = '찾을 수 없음 — TPC 아카데미';
  }
  const store = () => TPC.store;

  /* ---------- 이전/다음 (NAV 순서, 원본과 같음) ---------- */
  function step(d){
    const r = TPC.router.current;
    if (r && r.page === 'module') {
      const m = D.module(r.id), t = D.list[m.index + d];
      if (t) location.hash = href('module', t.code); else if (d < 0) location.hash = '#/';
    } else if (d > 0 && (!r || r.page === 'home')) location.hash = href('module', D.list[0].code);
  }

  /* ---------- 시작 ---------- */
  function init(){
    nav.init();
    TPC.searchPanel.init();

    ['home', 'industry', 'common', 'modules', 'search', 'module'].forEach(p => TPC.router.add(p, show));
    TPC.router.add('*', show);

    // 같은 페이지 안 스크롤 링크 (#sec-… 는 주소를 바꾸지 않는다)
    document.addEventListener('click', e => {
      const a = e.target.closest('[data-scroll]');
      if (!a) return;
      e.preventDefault();
      const t = document.getElementById(a.dataset.scroll);
      if (t) { t.scrollIntoView({ behavior: reduce.matches ? 'auto' : 'smooth', block: 'start' }); t.setAttribute('tabindex', '-1'); t.focus({ preventScroll: true }); }
    });

    // 단축키: Alt+←/→ 이전·다음, F 전체 화면(모듈 화면)
    document.addEventListener('keydown', e => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); step(1); }
      if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
      if (!e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'f' || e.key === 'F') && active === 'module') { e.preventDefault(); P.module.toggleFull(); }
    });

    // 모듈 안에서 온 요청
    TPC.modules.on('tpc:key', d => { if (d.key === 'ArrowRight') step(1); if (d.key === 'ArrowLeft') step(-1); if (d.key === '/') TPC.searchPanel.open(); });
    TPC.modules.on('tpc:link', d => {
      const code = D.codeByUrl(d.url);
      if (code) location.hash = href('module', code);
      else { const w = window.open(d.url, '_blank'); if (w) w.opener = null; }
    });

    // 헤더 그림자 (스크롤 시)
    const onScroll = () => document.body.classList.toggle('scrolled', window.scrollY > 4);
    window.addEventListener('scroll', onScroll, { passive: true }); onScroll();

    // 푸터 기준일은 data/curriculum.js 한 곳에서
    const fu = document.getElementById('footUpdated');
    if (fu) fu.textContent = TPC.curriculum.updated;

    TPC.router.start();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
