/*
 * components.js — 여러 화면에서 되풀이되는 UI 조각. 모두 html`` 결과를 돌려준다.
 */
(function(){
  const { html } = TPC.dom, D = TPC.data, icon = TPC.icon, href = TPC.router.href;
  const stepVar = key => `--c:var(--${key})`;

  const UI = TPC.ui = {
    /** 섹션 머리: 번호·영문 표제·제목·설명 */
    sectionHead({ no, eyebrow, title, lede, id }){
      return html`<header class="sec-head">
        ${eyebrow ? html`<p class="eyebrow">${no ? html`<span class="eyebrow-no num">${no}</span>` : ''}${eyebrow}</p>` : ''}
        <h2 ${id ? html`id="${id}"` : ''}>${title}</h2>
        ${lede ? html`<p class="sec-lede">${lede}</p>` : ''}
      </header>`;
    },

    /** 요약 수치 블록 */
    stats(items, cls){
      return html`<dl class="stats ${cls || ''}">${items.map(([k, v, unit]) =>
        html`<div><dt>${k}</dt><dd class="num">${v}${unit ? html`<small>${unit}</small>` : ''}</dd></div>`)}</dl>`;
    },

    /** 경로 표시 */
    crumbs(items){
      return html`<nav class="crumbs" aria-label="현재 위치"><ol>${items.map((it, i) => i === items.length - 1
        ? html`<li><span aria-current="page">${it[0]}</span></li>`
        : html`<li><a href="${it[1]}">${it[0]}</a></li>`)}</ol></nav>`;
    },

    /** 화살표 흐름 (공정·구조) */
    flow(steps, cls){
      return html`<ol class="flow ${cls || ''}">${steps.map((s, i) => html`<li><span class="flow-no num">${String(i + 1).padStart(2, '0')}</span><span class="flow-label">${s}</span></li>`)}</ol>`;
    },

    /** 칩 목록 */
    chips(list, cls){ return html`<ul class="chips ${cls || ''}">${list.map(x => html`<li>${x}</li>`)}</ul>`; },

    /** TPC 적용 등급 배지 */
    grade(g){
      const k = String(g).replace(/[^A-E~]/g, '');
      const first = k[0] || 'E';
      return html`<span class="grade" style="--g:var(--grade-${first})" title="TPC 적용 등급 ${k}">${k.replace('~', '–')}</span>`;
    },

    /** 산업 과정 색인 행 (홈) — 번호 · 이름 · 한 줄 설명 · 규모 */
    courseRow(ind){
      const n = ind.codes.length, done = TPC.store.visitedCount(ind.codes);
      return html`<li class="cx-item reveal" style="${stepVar('step-' + ind.step)}">
        <a href="${href('industry', ind.id)}">
          <span class="cx-no num">${String(ind.step).padStart(2, '0')}</span>
          <span class="cx-main">
            <span class="cx-head">${icon('ind-' + ind.id, 'cx-ic')}<span class="cx-name">${ind.name}</span></span>
            <span class="cx-why">${ind.why}</span>
          </span>
          <span class="cx-side">
            <span class="cx-meta num"><b>${n}</b>모듈<i aria-hidden="true"></i><b>${ind.hours}</b>h${done ? html`<i aria-hidden="true"></i><span class="done">${icon('check')}${done}/${n}</span>` : ''}</span>
            ${TPC.charts.levelBar(ind.lv, true)}
          </span>
          <span class="cx-go" aria-hidden="true">${icon('arrow')}</span>
        </a></li>`;
    },

    /** 학습 모듈 행 (산업 페이지·목록) */
    moduleRow(code, opts){
      const m = D.module(code), meta = D.meta(code), h = D.hoursOf(code), seen = TPC.store.visited(code);
      opts = opts || {};
      return html`<li class="mod-row ${seen ? 'is-seen' : ''}" style="${stepVar(m.key)}">
        <a href="${href('module', code)}">
          <span class="mod-code num">${code}</span>
          <span class="mod-body">
            <span class="mod-title">${m.title}</span>
            ${opts.lede !== false && meta.lede ? html`<span class="mod-lede">${meta.lede}</span>` : ''}
          </span>
          <span class="mod-side num">${h ? html`<span>${icon('clock')}${h}h</span>` : ''}${seen ? html`<span class="seen">${icon('check')}학습함</span>` : ''}</span>
        </a></li>`;
    },

    /** 모듈 칩 (전체 목록) */
    moduleChip(code){
      const m = D.module(code);
      return html`<a class="mod-chip ${TPC.store.visited(code) ? 'is-seen' : ''}" href="${href('module', code)}" style="${stepVar(m.key)}"><i class="num">${code}</i>${m.title}</a>`;
    },

    /** 바로가기 타일 */
    shortcut({ to, ic, kicker, title, text }){
      return html`<li class="shortcut reveal"><a href="${to}">
        <span class="sc-icon">${icon(ic)}</span>
        <span class="sc-kicker">${kicker}</span>
        <span class="sc-title">${title}</span>
        ${text ? html`<span class="sc-text">${text}</span>` : ''}
        <span class="sc-go">${icon('arrow')}</span></a></li>`;
    },

    /** 본사 요청 상태 배지 */
    status(s){
      const k = s.startsWith('반영') ? 'ok' : s.startsWith('회신') ? 'accent' : s.startsWith('요청') ? 'brand' : 'idle';
      return html`<span class="status status-${k}">${s}</span>`;
    },

    empty(text, action){ return html`<div class="empty"><p>${text}</p>${action || ''}</div>`; },
  };
})();
