/*
 * search-panel.js — 헤더 검색 패널. `/` 또는 Ctrl+K 로 열고 ↑↓ Enter Esc 로 조작.
 * 결과 두 묶음: 모듈(원본 규칙) / 본문 일치(검색 색인)
 */
(function(){
  const { html, render, $, $$ } = TPC.dom, D = TPC.data, S = TPC.search, icon = TPC.icon, href = TPC.router.href;
  let sel = -1, lastFocus = null;

  function results(q){
    const mods = S.modules(q).slice(0, 8);
    const body = S.body(q, 10);
    const all = S.body(q).length;
    if (!q.trim()) {
      return html`<div class="sp-hint">
        <p class="sp-label">빠른 이동</p>
        <ul class="sp-list">${['MAP', 'H1', 'H2', 'HQ'].map(c => html`<li><a href="${href('module', c)}"><i class="num">${c}</i>${D.module(c).title}</a></li>`)}</ul>
        <p class="sp-tip">코드(M5), 제목(장비 해부), 용어(디개싱, 이젝터)로 찾을 수 있습니다.</p></div>`;
    }
    if (!mods.length && !body.length) return html`<p class="sp-none">‘${q}’와 일치하는 결과가 없습니다.</p>`;
    return html`
      ${mods.length ? html`<p class="sp-label">모듈 <span class="num">${S.modules(q).length}</span></p>
        <ul class="sp-list">${mods.map(m => html`<li><a href="${href('module', m.code)}"><i class="num" style="--c:var(--${m.key})">${m.code}</i><span>${S.mark(m.title, q)}</span><small>${m.group}</small></a></li>`)}</ul>` : ''}
      ${body.length ? html`<p class="sp-label">본문 일치 <span class="num">${all}</span></p>
        <ul class="sp-list">${body.map(r => { const m = D.module(r.code); return html`<li><a href="${href('module', r.code + '/' + r.id)}"><i class="num" style="--c:var(--${m.key})">${r.code}</i><span>${S.mark(r.label, q)}</span><small>${m.title} · ${r.kind}</small></a></li>`; })}</ul>` : ''}
      <a class="sp-all" href="${href('search', null, { q })}">전체 결과 보기 ${icon('arrow')}</a>`;
  }

  function update(){
    sel = -1;
    render($('#spResults'), results($('#spInput').value));
  }
  function move(d){
    const links = $$('#spResults a');
    if (!links.length) return;
    sel = (sel + d + links.length) % links.length;
    links.forEach((a, i) => a.classList.toggle('is-active', i === sel));
    links[sel].scrollIntoView({ block: 'nearest' });
  }

  const P = TPC.searchPanel = {
    open(q){
      lastFocus = document.activeElement;
      $('#searchPanel').hidden = false;
      document.body.classList.add('search-open');
      $('#searchBtn').setAttribute('aria-expanded', 'true');
      const i = $('#spInput'); if (q != null) i.value = q; update(); i.focus(); i.select();
    },
    close(){
      if ($('#searchPanel').hidden) return;
      $('#searchPanel').hidden = true;
      document.body.classList.remove('search-open');
      $('#searchBtn').setAttribute('aria-expanded', 'false');
      if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
    },
    init(){
      $('#searchBtn').addEventListener('click', () => P.open());
      $('#spClose').addEventListener('click', P.close);
      $('#spInput').addEventListener('input', update);
      $('#spInput').addEventListener('keydown', e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
        else if (e.key === 'Enter') {
          e.preventDefault();
          const links = $$('#spResults a');
          const a = links[sel] || links.find(x => !x.classList.contains('sp-all')) ;
          if (a) { location.hash = a.getAttribute('href'); P.close(); }
        }
      });
      $('#searchPanel').addEventListener('click', e => { if (e.target.closest('a')) P.close(); if (e.target.id === 'searchPanel') P.close(); });
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape') P.close();
        const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
        if (!typing && (e.key === '/' || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey)))) { e.preventDefault(); P.open(); }
      });
    },
  };
})();
