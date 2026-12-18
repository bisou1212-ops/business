/*
 * navigation.js — 전역 내비게이션
 *  - 상단 헤더: 주 메뉴, 산업 과정 메가 메뉴, 현재 위치 표시
 *  - 사이드바: 단계별 접기/펴기, 목차 검색(원본 F2 규칙), 현재 모듈 표시, 레일(접힘) 모드
 *  - 모바일: 사이드바가 서랍으로 열림 (포커스 가둠, Esc·배경 클릭 닫기)
 *  - 테마 전환: 자동 → 라이트 → 다크
 */
(function(){
  const { html, render, $, $$ } = TPC.dom, D = TPC.data, icon = TPC.icon, href = TPC.router.href, store = TPC.store;
  const mq = matchMedia('(max-width: 1023px)');
  let state = { mode: 'hidden', code: null, step: null, page: null, filter: '' };
  let lastFocus = null;

  /* ---------------- 헤더 ---------------- */
  function renderMega(){
    const cols = [D.industries.slice(0, 5), D.industries.slice(5)];
    render($('#mega'), html`
      <div class="mega-in">
        <div class="mega-intro">
          <p class="eyebrow">INDUSTRY COURSES</p>
          <p class="mega-title">산업 과정 ${D.industries.length}</p>
          <p class="muted">산업 → 공정 → 장비 → 부품 → TPC 적용 → 고객·영업 순서로 배웁니다.</p>
          <a class="link-arrow" href="#MAP">${icon('map')}전체 지도 보기</a>
        </div>
        ${cols.map(col => html`<ul class="mega-list">${col.map(x => html`<li style="--c:var(--step-${x.step})">
          <a href="${href('industry', x.id)}" data-ind="${x.id}">
            <span class="mega-icon">${icon('ind-' + x.id)}</span>
            <span><b>${x.name}</b><small class="num">STEP ${x.step} · ${x.codes.length}개 모듈 · ${x.hours}h</small></span>
          </a></li>`)}</ul>`)}
      </div>`);
  }

  function setMega(open){
    const btn = $('#megaBtn'), panel = $('#mega');
    btn.setAttribute('aria-expanded', String(open));
    panel.hidden = !open;
  }

  /** 현재 위치를 헤더 메뉴에 표시 */
  function markHeader(page, code){
    const ind = code ? D.industryOfModule(code) : null;
    const key = page === 'module'
      ? (code === 'MAP' || code === 'HQ' ? code : code && code[0] === 'H' ? 'common' : ind ? 'industry' : 'home')
      : page;
    $$('[data-nav]').forEach(a => {
      const on = a.dataset.nav === key;
      a.classList.toggle('is-current', on);
      if (a.tagName === 'A') on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
    });
    $$('#mega [data-ind]').forEach(a => a.classList.toggle('is-current', !!(ind && a.dataset.ind === ind.id) || (page === 'industry' && a.dataset.ind === state.indId)));
  }

  /* ---------------- 사이드바 ---------------- */
  function groupOpen(g, gi){
    if (state.filter) return true;
    const saved = store.get('groups')[g.step];
    if (saved !== undefined) return saved;
    return gi === currentGroupIndex();
  }
  function currentGroupIndex(){
    if (state.code && D.module(state.code)) return D.module(state.code).gi;
    if (state.step) return D.groups.findIndex(g => g.step === state.step);
    return -1;
  }

  function renderSidebar(){
    const q = TPC.search.normalize(state.filter);
    const cur = currentGroupIndex();
    const groups = D.groups.map((g, gi) => {
      const its = g.items.filter(it => TPC.search.matches(it, g, q));
      if (!its.length) return '';
      const open = groupOpen(g, gi);
      const ind = D.industryByStep(g.step);
      return html`<section class="sb-group ${gi === cur ? 'is-current' : ''}" style="--c:var(--${g.key})">
        <h3><button type="button" class="sb-toggle" aria-expanded="${open}" aria-controls="sbg-${gi}" data-step="${g.step}">
          <span class="sb-step num">${g.step}</span><span class="sb-name">${g.group}</span>
          <span class="sb-count num">${g.items.length}</span>${icon('down', 'sb-chev')}
        </button></h3>
        <ul id="sbg-${gi}" ${open ? '' : html`hidden`}>
          ${ind ? html`<li><a class="sb-course ${state.page === 'industry' && state.indId === ind.id ? 'is-current' : ''}" href="${href('industry', ind.id)}" ${state.page === 'industry' && state.indId === ind.id ? html`aria-current="page"` : ''}>${icon('layers')}과정 소개</a></li>` : ''}
          ${its.map(it => html`<li><a href="${href('module', it.code)}" class="${it.code === state.code ? 'is-current' : ''} ${store.visited(it.code) ? 'is-seen' : ''}" ${it.code === state.code ? html`aria-current="page"` : ''}>
            <i class="num">${it.code}</i><span>${it.title}</span></a></li>`)}
        </ul></section>`;
    });
    const any = groups.some(Boolean);
    render($('#sbNav'), any ? html`${groups}` : html`<p class="sb-empty">‘${state.filter}’와 일치하는 모듈이 없습니다.<br><a href="${href('search', null, { q: state.filter })}">본문에서 찾기 →</a></p>`);

    // 레일: 단계 번호만
    render($('#sbRail'), html`<ul>${D.groups.map((g, gi) => html`<li><button type="button" data-rail="${gi}" class="${gi === cur ? 'is-current' : ''}" style="--c:var(--${g.key})" title="${g.step} · ${g.group}" aria-label="${g.step} ${g.group} 목차 열기">
      ${g.step === '부록' ? 'HQ' : String(g.step.replace('STEP ', '')).padStart(2, '0')}</button></li>`)}</ul>`);

    const curLink = $('#sbNav a.is-current');
    if (curLink && state.mode !== 'hidden') curLink.scrollIntoView({ block: 'nearest' });
  }

  function applyMode(){
    const shell = $('#shell');
    const mobile = mq.matches;
    shell.dataset.sidebar = mobile ? 'drawer' : state.mode;
    $('#railBtn').setAttribute('aria-label', state.mode === 'rail' ? '목차 펼치기' : '목차 접기');
    $('#railBtn').setAttribute('aria-expanded', String(state.mode === 'open'));
    render($('#railBtn'), html`${icon('sidebar')}`);
  }

  /* ---------------- 서랍 (모바일) ---------------- */
  function trap(e){
    if (e.key !== 'Tab') return;
    const f = $$('#sidebar a, #sidebar button, #sidebar input').filter(x => x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }
  function openDrawer(){
    lastFocus = document.activeElement;
    document.body.classList.add('drawer-open');
    $('#menuBtn').setAttribute('aria-expanded', 'true');
    $('#sidebar').setAttribute('role', 'dialog'); $('#sidebar').setAttribute('aria-modal', 'true');
    document.addEventListener('keydown', trap);
    setTimeout(() => { const f = $('#sbFilter'); f && f.focus(); }, 50);
  }
  function closeDrawer(){
    if (!document.body.classList.contains('drawer-open')) return;
    document.body.classList.remove('drawer-open');
    $('#menuBtn').setAttribute('aria-expanded', 'false');
    $('#sidebar').removeAttribute('role'); $('#sidebar').removeAttribute('aria-modal');
    document.removeEventListener('keydown', trap);
    if (lastFocus) lastFocus.focus();
  }

  /* ---------------- 테마 ---------------- */
  const THEMES = { auto: ['auto', '테마: 시스템 설정'], light: ['sun', '테마: 라이트'], dark: ['moon', '테마: 다크'] };
  function applyTheme(){
    const t = store.get('theme') || 'auto';
    if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
    const [ic, label] = THEMES[t];
    const b = $('#themeBtn'); render(b, html`${icon(ic)}<span class="sr-only">${label}</span>`); b.title = label + ' (누르면 바뀜)';
    TPC.modules.theme(t);
  }

  /* ---------------- 공개 ---------------- */
  TPC.navigation = {
    init(){
      renderMega();
      applyTheme();
      $('#megaBtn').addEventListener('click', () => setMega($('#mega').hidden));
      $('#mega').addEventListener('click', e => { if (e.target.closest('a')) setMega(false); });
      document.addEventListener('click', e => { if (!e.target.closest('.has-mega')) setMega(false); });
      $('#gnav').addEventListener('keydown', e => { if (e.key === 'Escape') { setMega(false); $('#megaBtn').focus(); } });

      $('#menuBtn').addEventListener('click', () => document.body.classList.contains('drawer-open') ? closeDrawer() : openDrawer());
      $('#scrim').addEventListener('click', closeDrawer);
      $('#sidebar').addEventListener('click', e => {
        const t = e.target.closest('.sb-toggle');
        if (t) {
          const open = t.getAttribute('aria-expanded') !== 'true';
          t.setAttribute('aria-expanded', String(open));
          $('#' + t.getAttribute('aria-controls')).hidden = !open;
          const g = store.get('groups'); g[t.dataset.step] = open; store.set('groups', g);
          return;
        }
        const r = e.target.closest('[data-rail]');
        if (r) {
          const g = D.groups[+r.dataset.rail], gs = store.get('groups'); gs[g.step] = true; store.set('groups', gs);
          TPC.navigation.setRail(false); renderSidebar();
          const b = $(`.sb-toggle[data-step="${g.step}"]`); b && (b.scrollIntoView({ block: 'start' }), b.focus());
          return;
        }
        if (e.target.closest('a') && mq.matches) closeDrawer();
      });
      $('#sbFilter').addEventListener('input', e => { state.filter = e.target.value; renderSidebar(); });
      $('#railBtn').addEventListener('click', () => TPC.navigation.setRail(state.mode !== 'rail'));
      $('#themeBtn').addEventListener('click', () => {
        const order = ['auto', 'light', 'dark'];
        store.set('theme', order[(order.indexOf(store.get('theme') || 'auto') + 1) % 3]);
        applyTheme();
      });
      document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDrawer(); });
      mq.addEventListener('change', () => { closeDrawer(); applyMode(); });
    },

    /** 화면이 바뀔 때마다 호출: page, code(모듈), indId(산업), mode */
    update(opts){
      Object.assign(state, opts);
      if (opts.code !== undefined) state.step = opts.code && D.module(opts.code) ? D.module(opts.code).step : null;
      if (opts.indId) state.step = D.industry(opts.indId).stepName;
      markHeader(state.page, state.code);
      applyMode();
      renderSidebar();
      closeDrawer();
      setMega(false);
    },

    setRail(on){
      if (state.mode === 'hidden') return;
      state.mode = on ? 'rail' : 'open';
      if (state.page === 'module') store.set('rail', on);
      applyMode();
    },
    refresh: renderSidebar,
    closeDrawer,
  };
})();
