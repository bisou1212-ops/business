/*
 * pages/module.js — 콘텐츠(모듈) 화면 (#M5, #M5/eq2)
 *  경로·과정 내 위치·진행 막대, 섹션 이동, 이전/다음(NAV 순서), 원본(claude.ai) 링크, 새 탭, 전체 화면.
 *  모듈 본문은 iframe 안에서 그대로 열린다. 같은 화면에서 모듈만 바뀌면 틀은 다시 그리지 않는다.
 */
(function(){
  const { html, render, $ } = TPC.dom, D = TPC.data, UI = TPC.ui, icon = TPC.icon, href = TPC.router.href, store = TPC.store;
  let cur = null;

  function place(code){
    if (code === 'MAP') return ['전체 지도', '#MAP'];
    if (code === 'HQ') return ['본사 요청', '#HQ'];
    if (code[0] === 'H') return ['공통기술', href('common')];
    const ind = D.industryOfModule(code);
    return [ind.name, href('industry', ind.id)];
  }

  function shell(){
    return html`<div class="viewer" id="viewer">
      <div class="mbar" id="mbar"></div>
      <ol class="mtrack" id="mtrack" aria-label="과정 안의 모듈"></ol>
      <div class="mframe">
        <div class="mloading" id="mloading" aria-hidden="true"></div>
        <iframe id="frame" title="모듈 내용" allow="fullscreen"></iframe>
      </div>
      <nav class="mbottom" id="mbottom" aria-label="이전·다음 모듈"></nav>
    </div>`;
  }

  function bar(code){
    const m = D.module(code), meta = D.meta(code), pos = D.position(code);
    const prev = D.list[m.index - 1], next = D.list[m.index + 1];
    const [pName, pHref] = place(code);
    const isFull = !!document.fullscreenElement || $('#viewer').classList.contains('is-full');
    const sections = meta.toc.filter(t => t.id);
    render($('#mbar'), html`
      <div class="mbar-main" style="--c:var(--${m.key})">
        <nav class="mbar-crumbs" aria-label="현재 위치"><a href="${pHref}">${pName}</a><span aria-hidden="true">/</span></nav>
        <h1 class="mbar-title"><span class="mbar-code num">${code}</span><span class="mbar-name">${m.title}</span></h1>
        <span class="mbar-pos num" title="${m.group} 안에서의 위치">${pos.index}<span>/</span>${pos.total}</span>
      </div>
      <div class="mbar-tools">
        ${sections.length ? html`<label class="mbar-sec"><span class="sr-only">이 모듈의 섹션으로 이동</span>
          <select id="mSection"><option value="">섹션 이동…</option>${sections.map(t => html`<option value="${t.id}">${t.n ? t.n + '  ' : ''}${t.label}</option>`)}</select></label>` : ''}
        <a class="tbtn" id="mPrev" href="${prev ? href('module', prev.code) : '#/'}" title="${prev ? '이전: ' + prev.code + ' ' + prev.title : '홈'} (Alt+←)">${icon('prev')}<span class="tbtn-l">${prev ? prev.code : '홈'}</span></a>
        <a class="tbtn" id="mNext" ${next ? html`href="${href('module', next.code)}"` : html`aria-disabled="true"`} title="${next ? '다음: ' + next.code + ' ' + next.title : '마지막 모듈'} (Alt+→)"><span class="tbtn-l">${next ? next.code : '끝'}</span>${icon('next')}</a>
        <span class="tsep" aria-hidden="true"></span>
        ${m.url ? html`<a class="tbtn icon-only" href="${m.url}" target="_blank" rel="noopener" title="원본 보기 (claude.ai, 인터넷 필요)">${icon('external')}<span class="sr-only">원본 보기</span></a>` : ''}
        <button type="button" class="tbtn icon-only" id="mPop" title="이 모듈만 새 탭에서 열기 (인쇄용)">${icon('newtab')}<span class="sr-only">새 탭</span></button>
        <button type="button" class="tbtn icon-only" id="mFull" title="${isFull ? '전체 화면 끝내기' : '전체 화면'} (F)" aria-pressed="${isFull}">${icon(isFull ? 'shrink' : 'expand')}<span class="sr-only">전체 화면</span></button>
      </div>`);
    render($('#mbottom'), html`
      <a class="tbtn" href="${prev ? href('module', prev.code) : '#/'}" aria-label="이전 ${prev ? prev.code + ' ' + prev.title : '홈'}">${icon('prev')}<span>${prev ? prev.code : '홈'}</span></a>
      <span class="num mb-pos">${code} · ${pos.index}/${pos.total}</span>
      <a class="tbtn" ${next ? html`href="${href('module', next.code)}"` : html`aria-disabled="true"`} aria-label="다음 ${next ? next.code + ' ' + next.title : '없음'}"><span>${next ? next.code : '끝'}</span>${icon('next')}</a>`);
    const group = D.groups.find(g => g.items.some(it => it.code === code));
    const track = $('#mtrack');
    track.style.setProperty('--c', `var(--${m.key})`);
    render(track, html`${group.items.map(it => html`<li><a class="${[it.code === code ? 'is-current' : '', store.visited(it.code) ? 'is-seen' : ''].join(' ')}" href="${href('module', it.code)}" title="${it.code} ${it.title}" ${it.code === code ? html`aria-current="page"` : ''}><span class="sr-only">${it.code} ${it.title}</span></a></li>`)}`);
    $('#frame').title = `모듈 내용: ${code} ${m.title}`;
  }

  function toggleFull(){
    const v = $('#viewer');
    if (document.fullscreenElement) document.exitFullscreen();
    else if (v.requestFullscreen && document.fullscreenEnabled) v.requestFullscreen().catch(() => v.classList.toggle('is-full'));
    else v.classList.toggle('is-full');
    setTimeout(() => cur && bar(cur), 120);
  }

  function wire(){
    const v = $('#viewer');
    v.addEventListener('change', e => { if (e.target.id === 'mSection' && e.target.value) { TPC.modules.goto(e.target.value); history.replaceState(null, '', '#' + cur + '/' + e.target.value); } });
    v.addEventListener('click', e => {
      if (e.target.closest('#mPop')) TPC.modules.openInNewTab(cur);
      if (e.target.closest('#mFull')) toggleFull();
      if (e.target.closest('[aria-disabled="true"]')) e.preventDefault();
    });
    $('#frame').addEventListener('load', () => { $('#mloading').classList.remove('is-on'); });
    document.addEventListener('fullscreenchange', () => cur && $('#viewer') && bar(cur));
  }

  // 모듈 → 셸 메시지
  TPC.modules.on('tpc:section', d => { const s = $('#mSection'); if (s && [...s.options].some(o => o.value === d.id)) s.value = d.id; });

  TPC.pages = TPC.pages || {};
  TPC.pages.module = {
    title: r => `${r.id} ${D.module(r.id).title} — TPC 아카데미`,
    exists: r => !!D.module(r.id),
    keepsView: () => !!$('#viewer'),
    render: () => shell(),
    mount(r){
      if (!$('#viewer').dataset.wired) { wire(); $('#viewer').dataset.wired = '1'; TPC.modules.attach($('#frame')); }
      const changed = cur !== r.id;
      cur = r.id;
      bar(cur);
      if (changed) $('#mloading').classList.add('is-on');
      TPC.modules.load(cur, r.section);
      store.visit(cur);
    },
    unmount(){ cur = null; TPC.modules.unload(); if (document.fullscreenElement) document.exitFullscreen(); },
    toggleFull,
  };
})();
