/*
 * pages/industry.js — 산업별 랜딩 페이지 (#/industry/<id>)
 *  01 산업 소개 · 02 산업 구조 · 03 주요 제조공정 · 04 주요 장비 · 05 자동화 구성
 *  06 TPC 적용 제품 · 07 경쟁사 대체 전략 · 08 관련 학습 모듈
 * 내용은 모두 원문 데이터에서 온다: MAP 모듈(const D), 모듈 요약(module-meta), 본사 요청(HQ).
 */
(function(){
  const { html, split } = TPC.dom, D = TPC.data, UI = TPC.ui, C = TPC.charts, icon = TPC.icon, href = TPC.router.href, store = TPC.store;

  const SECTIONS = [
    ['intro', '산업 소개', 'OVERVIEW'],
    ['structure', '산업 구조', 'INDUSTRY STRUCTURE'],
    ['process', '주요 제조공정', 'MANUFACTURING PROCESS'],
    ['equipment', '주요 장비', 'KEY EQUIPMENT'],
    ['automation', '자동화 구성', 'AUTOMATION'],
    ['tpc', 'TPC 적용 제품', 'TPC APPLICATION'],
    ['strategy', '경쟁사 대체 전략', 'COMPETITIVE STRATEGY'],
    ['learn', '관련 학습 모듈', 'LEARNING PATH'],
  ];

  /** [확인 필요]·[추정] 표기를 배지로 */
  const note = s => {
    const parts = String(s).split(/(\[확인 필요\]|\[추정\]|\[현장 확인\])/);
    return html`${parts.map(p => /^\[(확인 필요|추정|현장 확인)\]$/.test(p) ? html`<span class="chk">${p.slice(1, -1)}</span>` : p)}`;
  };
  /** "소재: a · b" → { label:'소재', items:[a,b] } */
  const groupsOf = s => split(s, ' / ').map(g => {
    const m = g.match(/^([^:·]{1,12}):\s*(.*)$/);
    return { label: m ? m[1] : '', items: split(m ? m[2] : g, ' · ') };
  });
  const tpcItems = s => split(s, ' · ').map(x => {
    const m = x.match(/^\[([A-E](?:~[A-E])?)\]\s*(.*)$/);
    return m ? { grade: m[1], text: m[2] } : { grade: null, text: x };
  });
  const modLinks = codes => codes.length ? html`<ul class="mod-list compact">${codes.map(c => UI.moduleRow(c, { lede: false }))}</ul>` : '';

  function section(i, body, aside){
    const [id, title, en] = SECTIONS[i];
    return html`<section class="ind-sec reveal" id="sec-${id}" aria-labelledby="h-${id}">
      <div class="ind-sec-head">
        ${UI.sectionHead({ no: String(i + 1).padStart(2, '0'), eyebrow: en, title, id: 'h-' + id })}
        ${aside || ''}
      </div>
      <div class="ind-sec-body">${body}</div>
    </section>`;
  }

  function header(x){
    const first = x.codes[0], done = store.visitedCount(x.codes);
    const next = x.codes.find(c => !store.visited(c)) || first;
    return html`<header class="page-hero" style="--c:var(--step-${x.step})">
      <div class="wrap page-hero-in">
        <div>
          ${UI.crumbs([['홈', '#/'], ['산업 과정', href('modules', null, { step: x.step })], [x.name]])}
          <p class="page-kicker num">STEP ${String(x.step).padStart(2, '0')} · ${x.en.toUpperCase()}</p>
          <h1 class="page-title">${x.name}</h1>
          <p class="page-lede">${x.why}</p>
          <div class="page-cta">
            <a class="btn btn-accent" href="${href('module', next)}">${icon('arrow')}<span>${done ? '이어서 학습' : '과정 시작'} <small>${next} ${D.module(next).title}</small></span></a>
            <a class="btn btn-ghost-light" href="${href('industry', x.id, { sec: 'learn' })}" data-scroll="sec-learn">${icon('list')}학습 경로</a>
          </div>
        </div>
        <div class="page-hero-side">
          ${UI.stats([['모듈', x.codes.length, '개'], ['예상 학습', x.hours, 'h'], ['진행', `${done}/${x.codes.length}`]], 'on-brand')}
          <div class="lv-on-brand">${C.levelBar(x.lv)}</div>
        </div>
      </div>
      <div class="wrap hero-flow-wrap">
        <p class="hero-flow-label">${icon('layers')}제조 흐름</p>
        <ol class="hero-flow">${split(x.proc, ' → ').map((p, i) => html`<li><span class="num">${String(i + 1).padStart(2, '0')}</span>${p}</li>`)}</ol>
      </div>
      <span class="page-hero-mark" aria-hidden="true">${icon('ind-' + x.id)}</span>
    </header>`;
  }

  function localNav(x){
    return html`<nav class="local-nav" aria-label="이 페이지의 구성"><div class="wrap"><ol>${SECTIONS.map(([id, t], i) =>
      html`<li><a href="${href('industry', x.id, { sec: id })}" data-scroll="sec-${id}"><span class="num">${String(i + 1).padStart(2, '0')}</span>${t}</a></li>`)}</ol></div></nav>`;
  }

  function body(x){
    const cust = groupsOf(x.cust), maker = groupsOf(x.maker);
    const proc = split(x.proc, ' → '), sub = split(x.sub, ' / ');
    // 한 줄에 하나만 남지 않도록: 5개까지 한 줄, 3의 배수는 3열, 나머지는 4열
    const cols = proc.length <= 5 ? proc.length : proc.length % 3 === 0 ? 3 : 4;
    const paired = proc.length === sub.length;
    const tpc = tpcItems(x.tpc);
    const hq = D.hqFor(x);
    const intro = D.meta(x.roles.map[0]);

    return html`
      ${section(0, html`
        <p class="lead">${x.why}</p>
        <div class="kv">
          <h3>대표 제품</h3>${UI.chips(split(x.prod, ' · '))}
        </div>
        ${intro.lede ? html`<blockquote class="quote"><p>${intro.lede}</p><cite><a href="${href('module', x.roles.map[0])}">${x.roles.map[0]} ${D.module(x.roles.map[0]).title} ${icon('arrow')}</a></cite></blockquote>` : ''}
      `)}

      ${section(1, html`
        <div class="chain3">
          <div class="chain3-col"><p class="chain3-label">${icon('layers')}TPC 부품 공급</p><p class="chain3-text">공압·진공·전동 부품과 로봇 — 장비 안 적용 위치는 06에서</p></div>
          <span class="chain3-arrow" aria-hidden="true">${icon('arrow')}</span>
          <div class="chain3-col"><p class="chain3-label">${icon('grid')}장비 Maker</p>${maker.map(g => html`${g.label ? html`<p class="chain3-sub">${g.label}</p>` : ''}${UI.chips(g.items.map(note))}`)}</div>
          <span class="chain3-arrow" aria-hidden="true">${icon('arrow')}</span>
          <div class="chain3-col"><p class="chain3-label">${icon('home')}최종 고객</p>${cust.map(g => html`${g.label ? html`<p class="chain3-sub">${g.label}</p>` : ''}${UI.chips(g.items.map(note))}`)}</div>
        </div>
        ${modLinks(x.roles.market.concat(x.roles.maker))}
      `, html`<p class="sec-aside">부품이 장비 Maker를 거쳐 최종 고객의 라인에 들어갑니다. 영업 경로도 같은 순서입니다.</p>`)}

      ${section(2, html`
        <ol class="process" style="--n:${cols}">${proc.map((p, i) => html`<li class="${(i + 1) % cols === 0 ? 'row-end' : ''}"><span class="process-no num">${String(i + 1).padStart(2, '0')}</span><b>${p}</b>${paired ? html`<span class="process-sub">${split(sub[i], ' · ').join(' · ')}</span>` : ''}</li>`)}</ol>
        ${paired ? '' : html`<div class="kv"><h3>세부 공정</h3>${sub.map(s => html`<p class="sub-line">${split(s, ' · ').join(' · ')}</p>`)}</div>`}
      `)}

      ${section(3, html`
        <div class="kv"><h3>대표 장비</h3>${UI.chips(split(x.eq, ' · '), 'chips-strong')}</div>
        <div class="kv"><h3>장비 구조</h3>${split(x.struct, ' / ').map(f => UI.flow(split(f, ' → ')))}</div>
        <div class="kv"><h3>장비 해부 모듈</h3><ul class="mod-list">${x.roles.equip.map(c => UI.moduleRow(c))}</ul></div>
      `)}

      ${section(4, html`
        <div class="kv"><h3>자동화 흐름</h3>${UI.flow(split(x.auto, ' → '), 'flow-accent')}</div>
        <div class="two">
          <div class="kv"><h3>구동 원리</h3><ul class="bullets">${split(x.drive, ' · ').map(d => html`<li>${d}</li>`)}</ul></div>
          <div class="kv"><h3>핵심 부품</h3>${UI.chips(split(x.parts, ' · '))}</div>
        </div>
        <div class="kv"><h3>공통기술 비중</h3>
          <dl class="mat-row">${C.MAT.map((m, i) => html`<div class="${i < 2 ? 'is-tpc' : ''}"><dt>${m}</dt><dd>${C.dots(x.mat[i])}</dd></div>`)}</dl></div>
      `)}

      ${section(5, html`
        <div class="table-wrap"><table class="tpc-table">
          <caption class="sr-only">${x.name} TPC 적용 제품과 예비 등급</caption>
          <thead><tr><th scope="col">등급</th><th scope="col">적용 위치 · 제품</th></tr></thead>
          <tbody>${tpc.map(t => html`<tr><td>${t.grade ? UI.grade(t.grade) : html`<span class="grade grade-note">참고</span>`}</td><td>${t.text}</td></tr>`)}</tbody>
        </table></div>
        <ul class="grade-legend">${D.grades.map(([g, n]) => html`<li>${UI.grade(g)}${n}</li>`)}</ul>
        <p class="footnote">${D.gradeNote}</p>
      `, html`<p class="sec-aside">등급은 예비 판정이며 각 과정의 TPC 모듈에서 장비별로 다시 판정합니다.</p>`)}

      ${section(6, html`
        <ol class="strategy">${split(x.sales, ' · ').map((s, i) => html`<li><span class="num">${i + 1}</span><p>${s}</p></li>`)}</ol>
        ${x.roles.tpc.map(c => { const m = D.meta(c); return html`<article class="feature-mod">
          <p class="eyebrow">대체 전략 모듈</p>
          <h3><a href="${href('module', c)}"><span class="num">${c}</span> ${D.module(c).title}</a></h3>
          ${m.lede ? html`<p>${m.lede}</p>` : ''}
          ${m.toc.length ? html`<p class="feature-label">다루는 내용</p><ul class="toc-chips">${m.toc.filter(t => t.id).slice(0, 10).map(t => html`<li><a href="${href('module', c + '/' + t.id)}">${t.label}</a></li>`)}</ul>` : ''}
        </article>`; })}
        ${hq.length ? html`<div class="kv"><h3>관련 본사 요청 <span class="num muted">${hq.length}건</span></h3>
          <div class="table-wrap"><table class="hq-table"><thead><tr><th scope="col">#</th><th scope="col">요청</th><th scope="col">관련 모듈</th><th scope="col">상태</th></tr></thead>
          <tbody>${hq.map(r => html`<tr><td class="num">${r.no}</td><td>${r.request}${r.why ? html`<small>${r.why}</small>` : ''}</td>
            <td>${r.modules.filter(c => D.module(c)).map(c => html`<a class="code-link num" href="${href('module', c)}">${c}</a> `)}</td><td>${UI.status(r.status)}</td></tr>`)}</tbody></table></div>
          <a class="link-arrow" href="#HQ">${icon('inbox')}본사 요청 목록 전체</a></div>` : ''}
      `)}

      ${section(7, html`
        <ol class="path">${D.roles.map(([r, name], i) => {
          const cs = x.roles[r] || [];
          if (!cs.length) return '';
          const done = cs.every(c => store.visited(c));
          return html`<li class="path-step ${done ? 'is-done' : ''}">
            <div class="path-head"><span class="path-no num">${i + 1}</span><b>${name}</b><span class="num muted">${cs.length}개</span></div>
            <ul class="mod-list">${cs.map(c => UI.moduleRow(c))}</ul></li>`;
        })}</ol>
      `)}`;
  }

  function pager(x){
    const i = D.industries.indexOf(x), p = D.industries[i - 1], n = D.industries[i + 1];
    return html`<nav class="pager wrap" aria-label="다른 산업 과정">
      ${p ? html`<a class="pager-prev" href="${href('industry', p.id)}"><small>${icon('prev')}이전 과정</small><b>STEP ${p.step} ${p.name}</b></a>` : html`<a class="pager-prev" href="#MAP"><small>${icon('prev')}처음</small><b>전체 지도</b></a>`}
      ${n ? html`<a class="pager-next" href="${href('industry', n.id)}"><small>다음 과정${icon('next')}</small><b>STEP ${n.step} ${n.name}</b></a>` : html`<a class="pager-next" href="${href('common')}"><small>다음${icon('next')}</small><b>공통기술 핸드북</b></a>`}
    </nav>`;
  }

  TPC.pages = TPC.pages || {};
  TPC.pages.industry = {
    SECTIONS,
    title: r => (D.industry(r.id) ? D.industry(r.id).name + ' — ' : '') + 'TPC 아카데미',
    exists: r => !!D.industry(r.id),
    render(r){
      const x = D.industry(r.id);
      return html`${header(x)}${localNav(x)}<div class="wrap ind-body">${body(x)}</div>${pager(x)}`;
    },
    /** #/industry/semi?sec=tpc → 해당 섹션으로 (새 탭·공유 주소용) */
    mount(r){
      const t = r.params.sec && document.getElementById('sec-' + r.params.sec);
      if (t) requestAnimationFrame(() => t.scrollIntoView({ block: 'start' }));
    },
  };
})();
