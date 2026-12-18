/*
 * pages/catalog.js — 전체 모듈 표 (#/modules?step=&role=&q=&seen=)
 * 검색·필터 상태는 주소에 남아 공유·뒤로 가기가 된다.
 */
(function(){
  const { html, render, $ } = TPC.dom, D = TPC.data, UI = TPC.ui, icon = TPC.icon, href = TPC.router.href, store = TPC.store;

  function filtered(p){
    const q = TPC.search.normalize(p.q);
    return D.list.filter(m =>
      (!p.step || m.step === (p.step === 'appendix' ? '부록' : 'STEP ' + p.step)) &&
      (!p.role || D.roleOf(m.code) === p.role) &&
      (!p.seen || (p.seen === 'yes') === store.visited(m.code)) &&
      TPC.search.matches(m, m, q));
  }

  function rows(list){
    if (!list.length) return html`<tr><td colspan="6">${UI.empty('조건에 맞는 모듈이 없습니다.', html`<button type="button" class="btn btn-secondary" data-reset>필터 초기화</button>`)}</td></tr>`;
    return html`${list.map(m => { const r = D.roleOf(m.code), h = D.hoursOf(m.code); return html`<tr style="--c:var(--${m.key})">
      <td><a class="code-link num" href="${href('module', m.code)}">${m.code}</a></td>
      <th scope="row"><a href="${href('module', m.code)}">${m.title}</a></th>
      <td>${m.group}</td>
      <td>${r ? D.roleName(r) : html`<span class="muted">—</span>`}</td>
      <td class="num">${h ? h + 'h' : html`<span class="muted">—</span>`}</td>
      <td class="cat-act">${store.visited(m.code) ? html`<span class="seen">${icon('check')}학습함</span>` : ''}
          ${m.url ? html`<a class="ext" href="${m.url}" target="_blank" rel="noopener" title="원본(claude.ai)">${icon('external')}<span class="sr-only">${m.code} 원본 열기</span></a>` : ''}</td>
    </tr>`; })}`;
  }

  function update(p, replace){
    const list = filtered(p);
    render($('#catRows'), rows(list));
    render($('#catCount'), html`<b class="num">${list.length}</b> / ${D.list.length}개`);
    if (replace) history.replaceState(null, '', href('modules', null, p));
  }

  TPC.pages = TPC.pages || {};
  TPC.pages.modules = {
    title: () => '전체 모듈 — TPC 아카데미',
    render(r){
      const p = r.params;
      const opt = (v, cur, label) => html`<option value="${v}" ${String(cur || '') === v ? html`selected` : ''}>${label}</option>`;
      return html`
      <header class="page-head wrap">
        ${UI.crumbs([['홈', '#/'], ['전체 모듈']])}
        <h1 class="page-title-dark">전체 모듈</h1>
        <p class="page-lede-dark">${D.groups.length}개 묶음 ${D.list.length}개 모듈. 산업·학습 단계·학습 여부로 거르고, 코드·제목으로 찾습니다.</p>
      </header>
      <div class="wrap page-body">
        <form class="filters" id="catForm" role="search" aria-label="모듈 거르기">
          <label class="grow"><span>검색</span><input type="search" name="q" value="${p.q || ''}" placeholder="코드·제목 (예: M5, 장비 해부)"></label>
          <label><span>산업·묶음</span><select name="step">${opt('', p.step, '전체')}${D.groups.map(g => opt(g.step === '부록' ? 'appendix' : g.step.replace('STEP ', ''), p.step, `${g.step} · ${g.group}`))}</select></label>
          <label><span>학습 단계</span><select name="role">${opt('', p.role, '전체')}${D.roles.map(([k, n]) => opt(k, p.role, n))}</select></label>
          <label><span>학습 여부</span><select name="seen">${opt('', p.seen, '전체')}${opt('yes', p.seen, '학습함')}${opt('no', p.seen, '아직')}</select></label>
          <p class="filters-count" id="catCount" aria-live="polite"></p>
        </form>
        <div class="table-wrap"><table class="cat-table">
          <thead><tr><th scope="col">코드</th><th scope="col">제목</th><th scope="col">산업·묶음</th><th scope="col">학습 단계</th><th scope="col">학습</th><th scope="col"><span class="sr-only">상태·원본</span></th></tr></thead>
          <tbody id="catRows"></tbody></table></div>
      </div>`;
    },
    mount(r){
      const form = $('#catForm');
      const read = () => Object.fromEntries([...new FormData(form)].filter(([, v]) => v));
      update(r.params, false);
      form.addEventListener('input', () => update(read(), true));
      form.addEventListener('submit', e => e.preventDefault());
      $('#catRows').addEventListener('click', e => {
        if (!e.target.closest('[data-reset]')) return;
        form.querySelectorAll('select').forEach(s => { s.value = ''; });
        form.querySelector('input').value = '';
        update({}, true);
      });
    },
  };
})();
