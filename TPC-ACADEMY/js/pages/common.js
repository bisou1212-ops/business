/*
 * pages/common.js — 공통기술 (#/common): 핸드북 H1·H2, 공통기술 5종, 산업 × 공통기술 비중
 */
(function(){
  const { html } = TPC.dom, D = TPC.data, UI = TPC.ui, C = TPC.charts, icon = TPC.icon, href = TPC.router.href;

  function handbook(code){
    const m = D.module(code), meta = D.meta(code);
    return html`<article class="hb-card reveal" style="--c:var(--${m.key})">
      <p class="eyebrow num">${code} · HANDBOOK</p>
      <h2><a href="${href('module', code)}">${m.title}</a></h2>
      ${meta.lede ? html`<p class="hb-lede">${meta.lede}</p>` : ''}
      <dl class="hb-facts">${meta.facts.filter(f => !['모듈', '과정'].includes(f[0])).map(f => html`<div><dt>${f[0]}</dt><dd>${f[1]}</dd></div>`)}</dl>
      <ol class="hb-toc">${meta.toc.filter(t => t.id).map(t => html`<li><a href="${href('module', code + '/' + t.id)}"><span class="num">${t.n}</span>${t.label}</a></li>`)}</ol>
      <a class="btn btn-primary" href="${href('module', code)}">${icon('book')}핸드북 열기</a>
    </article>`;
  }

  TPC.pages = TPC.pages || {};
  TPC.pages.common = {
    title: () => '공통기술 — TPC 아카데미',
    render(){
      const g = D.groups.find(x => x.step === 'STEP 11');
      return html`
      <header class="page-hero" style="--c:var(--step-11)"><div class="wrap page-hero-in">
        <div>
          ${UI.crumbs([['홈', '#/'], ['공통기술']])}
          <p class="page-kicker">STEP 11 · COMMON TECHNOLOGY</p>
          <h1 class="page-title">공통기술 핸드북</h1>
          <p class="page-lede">${D.meta('H1').lede}</p>
        </div>
        <div class="page-hero-side">${UI.stats([['핸드북', g.items.length, '권'], ['공통기술', D.common.length, '종'], ['예상 학습', D.common.reduce((s, x) => s + x.hours, 0), 'h']], 'on-brand')}</div>
      </div></header>
      <div class="wrap page-body">
        <div class="hb-grid">${g.items.map(it => handbook(it.code))}</div>
        <section class="band-inner reveal" aria-labelledby="ct">
          ${UI.sectionHead({ eyebrow: 'CORE TECHNOLOGIES', title: '공통기술 5종', id: 'ct', lede: 'Master Mind Map 기준 학습시간과 초·중·고급 배분입니다.' })}
          <div class="viz-grid">
            <div class="viz-card">${C.bars(D.common.map(x => ({ id: x.name, label: x.name, value: x.hours })))}</div>
            <ul class="ct-list">${D.common.map(x => html`<li><b>${x.name}</b><span>${x.note}</span>${C.levelBar(x.lv, true)}</li>`)}</ul>
          </div>
        </section>
        <section class="band-inner reveal" aria-labelledby="mx">
          ${UI.sectionHead({ eyebrow: 'INDUSTRY × TECHNOLOGY', title: '산업별 공통기술 비중', id: 'mx' })}
          <div class="viz-card">${C.matrix(D.industries)}</div>
        </section>
      </div>`;
    },
  };
})();
