/*
 * pages/search.js — 검색 결과 (#/search?q=&step=)
 */
(function(){
  const { html, render, $ } = TPC.dom, D = TPC.data, S = TPC.search, UI = TPC.ui, href = TPC.router.href;

  function results(q, step){
    const inStep = code => !step || D.module(code).step === step;
    if (!q.trim()) return UI.empty('검색어를 입력하세요. 코드(M5), 제목(장비 해부), 용어(디개싱, 이젝터)로 찾을 수 있습니다.');
    const mods = S.modules(q).filter(m => inStep(m.code));
    const body = S.body(q).filter(r => inStep(r.code));
    if (!mods.length && !body.length) return UI.empty(`‘${q}’와 일치하는 결과가 없습니다.`);
    const byCode = {};
    body.forEach(r => { (byCode[r.code] = byCode[r.code] || []).push(r); });
    return html`
      ${mods.length ? html`<section class="sr-sec"><h2>모듈 <span class="num muted">${mods.length}</span></h2><ul class="mod-list">${mods.map(m => UI.moduleRow(m.code))}</ul></section>` : ''}
      ${body.length ? html`<section class="sr-sec"><h2>본문 일치 <span class="num muted">${body.length}</span></h2>
        <ul class="sr-groups">${Object.entries(byCode).map(([c, rs]) => { const m = D.module(c); return html`<li style="--c:var(--${m.key})">
          <a class="sr-mod" href="${href('module', c)}"><i class="num">${c}</i>${m.title}<small>${m.group}</small></a>
          <ul>${rs.map(r => html`<li><a href="${href('module', c + '/' + r.id)}"><span class="sr-kind">${r.kind}</span>${S.mark(r.label, q)}</a></li>`)}</ul></li>`; })}</ul></section>` : ''}`;
  }

  TPC.pages = TPC.pages || {};
  TPC.pages.search = {
    title: r => (r.params.q ? `‘${r.params.q}’ 검색 — ` : '검색 — ') + 'TPC 아카데미',
    render(r){
      const q = r.params.q || '', step = r.params.step || '';
      return html`<header class="page-head wrap">
        ${UI.crumbs([['홈', '#/'], ['검색']])}
        <h1 class="page-title-dark">검색</h1>
        <form class="filters" id="srForm" role="search" aria-label="모듈·본문 검색">
          <label class="grow"><span>검색어</span><input type="search" name="q" value="${q}" placeholder="코드·제목·용어 (예: 디개싱)" autocomplete="off"></label>
          <label><span>산업·묶음</span><select name="step"><option value="">전체</option>${D.groups.map(g => html`<option value="${g.step}" ${g.step === step ? html`selected` : ''}>${g.step} · ${g.group}</option>`)}</select></label>
        </form>
      </header>
      <div class="wrap page-body" id="srOut" aria-live="polite">${results(q, step)}</div>`;
    },
    mount(){
      const f = $('#srForm');
      const run = () => {
        const p = Object.fromEntries([...new FormData(f)].filter(([, v]) => v));
        history.replaceState(null, '', href('search', null, p));
        render($('#srOut'), results(p.q || '', p.step || ''));
      };
      f.addEventListener('input', run);
      f.addEventListener('submit', e => { e.preventDefault(); run(); });
      const i = f.querySelector('input'); i.focus(); i.setSelectionRange(i.value.length, i.value.length);
    },
  };
})();
