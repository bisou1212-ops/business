/*
 * pages/home.js — 메인 홈
 *  히어로 → 아카데미 소개(지식 사슬) → 산업 과정 카드 → 주요 기술 콘텐츠 → 데이터 → 전체 모듈
 */
(function(){
  const { html } = TPC.dom, D = TPC.data, UI = TPC.ui, C = TPC.charts, icon = TPC.icon, href = TPC.router.href, store = TPC.store;

  function hero(st){
    const last = store.last() && D.module(store.last());
    const first = D.industries[0];
    return html`<section class="hero" aria-labelledby="hero-title">
      <div class="hero-in">
        <div class="hero-copy">
          <p class="hero-kicker"><span class="tpc-mark" aria-hidden="true"></span>TPC ACADEMY · INDUSTRIAL SALES ENGINEERING</p>
          <h1 id="hero-title" class="hero-title">산업을 이해하면<br>장비가 보이고,<br><em>장비를 이해하면<br>영업이 보입니다.</em></h1>
          <p class="hero-lede">산업에서 공정, 장비, 부품, TPC 적용, 고객·영업까지 이어지는 기술영업 학습 과정입니다. ${st.courses}개 산업, ${st.modules}개 모듈을 인터넷 없이 열고, 퀴즈 채점과 계산기도 그대로 씁니다.</p>
          <div class="hero-cta">
            ${last
              ? html`<a class="btn btn-accent" href="${href('module', last.code)}">${icon('arrow')}<span>이어서 보기 <small>${last.code} ${last.title}</small></span></a>`
              : html`<a class="btn btn-accent" href="${href('industry', first.id)}">${icon('arrow')}<span>${first.name}부터 시작하기</span></a>`}
            <a class="btn btn-ghost-light" href="#MAP">${icon('map')}전체 지도 보기</a>
          </div>
        </div>
        <figure class="hero-figure">
          <img src="assets/images/hero-automation.svg" width="1200" height="860" alt="자동화 셀 정면도. 갠트리의 가이드 실린더(P1)와 진공 패드(V1)가 셀을 집고, 밸브 매니폴드(P2), FRL(P3), 공압 그리퍼(P4), 6축 로봇(R1), 광전 센서(S1)의 위치를 표시한 도면" decoding="async">
          <figcaption>DRAWING 01 — 자동화 셀의 TPC 부품 위치 (P 공압 · V 진공 · M 모션 · R 로봇 · S 센서)</figcaption>
        </figure>
      </div>
      <div class="hero-stats">
        ${UI.stats([
          ['학습 모듈', st.modules, '개'], ['산업 과정', st.courses, '개'], ['예상 학습시간', st.hours, 'h'],
          ['공통기술', st.commonHours, 'h'], ['본사 요청', st.hq, '건'], ['기준일', st.updated],
        ], 'on-brand')}
      </div>
    </section>`;
  }

  function intro(){
    return html`<section class="band band-sunk" aria-labelledby="about">
      <div class="wrap">
        <div class="split">
          ${UI.sectionHead({ no: '02', eyebrow: 'ABOUT THE ACADEMY', title: '부품을 파는 것이 아니라, 장비의 문제를 푸는 영업', id: 'about',
            lede: '모든 산업 과정은 같은 지식 사슬을 따릅니다. 제품에서 출발해 공정과 장비, 구동 원리를 거쳐 TPC 제품이 들어갈 자리와 영업 포인트까지 한 번에 연결합니다.' })}
          <ul class="principles">
            <li class="reveal"><b>${icon('layers')}산업 단위 학습</b><span>산업 지도 → 시장·제품·공정 → 장비 해부 → 자동화·TPC → Maker·고객 → 종합의 6단계</span></li>
            <li class="reveal"><b>${icon('grid')}장비 21항목 해부</b><span>목적·구조·동작 순서부터 공압·진공·전동 위치, 고장·유지보수, 영업 접근까지</span></li>
            <li class="reveal"><b>${icon('check')}평가와 현장 테스트</b><span>모듈마다 퀴즈 채점, 서술형 답안 모으기, 현장 확인 질문</span></li>
          </ul>
        </div>
        <div class="chain-wrap reveal">
          <p class="chain-caption">지식 사슬 ${D.layers.length}단계</p>
          <ol class="chain">${D.layers.map(([k, name], i) => html`<li class="${k === 'tpc' ? 'is-tpc' : ''}"><span class="num">${String(i + 1).padStart(2, '0')}</span>${name}</li>`)}</ol>
        </div>
      </div>
    </section>`;
  }

  function courses(){
    return html`<section class="band band-courses" aria-labelledby="courses">
      <div class="wrap">
        <div class="sec-row">
          ${UI.sectionHead({ no: '01', eyebrow: 'INDUSTRY COURSES', title: '산업별 과정', id: 'courses', lede: '권장 학습 순서대로 놓았습니다. 산업을 고르면 산업 구조부터 TPC 적용 제품, 관련 모듈까지 한 페이지에서 봅니다.' })}
          <a class="link-arrow" href="${href('modules')}">${icon('list')}전체 모듈 표</a>
        </div>
        <ol class="cx" aria-label="산업 과정 ${D.industries.length}개">${D.industries.map(UI.courseRow)}</ol>
      </div>
    </section>`;
  }

  function shortcuts(){
    const equip = D.industries.map(x => x.roles.equip[0]).filter(Boolean);
    return html`<section class="band" aria-labelledby="shortcuts">
      <div class="wrap">
        ${UI.sectionHead({ no: '03', eyebrow: 'KEY CONTENT', title: '주요 기술 콘텐츠', id: 'shortcuts' })}
        <div class="kc">
          <div class="kc-feature reveal">
            <p class="kc-kicker num">STEP 11 · 공통기술 핸드북</p>
            <ul class="kc-books">${['H1', 'H2'].map(c => html`<li><a href="${href('module', c)}">
              <span class="kc-code num">${c}</span>
              <span class="kc-body"><b>${D.module(c).title}</b><span>${D.meta(c).lede}</span></span>
              <span class="kc-go" aria-hidden="true">${icon('arrow')}</span></a></li>`)}</ul>
            <a class="kc-more" href="${href('common')}">${icon('layers')}산업별 공통기술 비중 보기</a>
          </div>
          <ul class="kc-side">
            ${UI.shortcut({ to: '#MAP', ic: 'map', kicker: 'STEP 0', title: 'Master Mind Map', text: '산업 × 공통기술 비중, 권장 학습 순서와 예상 시간, 학습 시스템 운영 방식' })}
            ${UI.shortcut({ to: '#HQ', ic: 'inbox', kicker: '부록', title: `본사 요청 목록 ${D.hq.length}건`, text: '과정마다 쌓은 자료·개발 요청. 전 과정이 끝난 뒤 한 번에 본사에 요청합니다.' })}
          </ul>
        </div>
        <div class="equip-strip reveal">
          <p class="strip-label">${icon('grid')}산업별 장비 해부</p>
          <ul>${equip.map(c => { const m = D.module(c), ind = D.industryOfModule(c); return html`<li><a href="${href('module', c)}" style="--c:var(--${m.key})"><i class="num">${c}</i><span><b>${ind.name}</b>${m.title}</span></a></li>`; })}</ul>
        </div>
      </div>
    </section>`;
  }

  function dataBand(){
    const rows = D.industries.map(x => ({ id: x.id, label: x.name, value: x.hours, href: href('industry', x.id) }));
    return html`<section class="band band-sunk" aria-labelledby="data">
      <div class="wrap">
        ${UI.sectionHead({ no: '04', eyebrow: 'CURRICULUM DATA', title: '과정 한눈에 보기', id: 'data', lede: 'Master Mind Map(STEP 0)의 과정 설계 데이터입니다.' })}
        <div class="viz-grid">
          <div class="viz-card reveal">
            <h3>산업별 예상 학습시간</h3>
            ${C.bars(rows, { highlight: rows.reduce((a, b) => b.value > a.value ? b : a).id })}
            <p class="viz-note">합계 <b class="num">${rows.reduce((s, r) => s + r.value, 0)}h</b> · 공통기술 별도 <b class="num">${D.common.reduce((s, x) => s + x.hours, 0)}h</b></p>
          </div>
          <div class="viz-card reveal">
            <h3>산업 × 공통기술 비중</h3>
            ${C.matrix(D.industries)}
            <p class="viz-note">●가 많을수록 그 산업에서 해당 기술의 비중이 큽니다. <span class="tpc-chip">공압·진공</span>은 TPC 주력 분야입니다.</p>
          </div>
        </div>
      </div>
    </section>`;
  }

  function allModules(){
    return html`<section class="band" aria-labelledby="all">
      <div class="wrap">
        <details class="all-mods">
          <summary><span>${UI.sectionHead({ no: '05', eyebrow: 'ALL MODULES', title: `전체 모듈 ${D.list.length}`, id: 'all' })}</span><span class="all-toggle">${icon('down')}<span>펼치기</span></span></summary>
          <div class="courses">${D.groups.map(g => html`<div class="course" style="--c:var(--${g.key})">
            <span class="course-step num">${g.step}</span><h3>${g.group}<small>${g.items.length}개 모듈</small></h3>
            <div class="mods">${g.items.map(it => UI.moduleChip(it.code))}</div></div>`)}</div>
        </details>
        <p class="footnote">각 모듈의 출처 링크는 인터넷이 연결되어 있을 때 열립니다. Alt+← / Alt+→ 로 이전·다음 모듈, <kbd>/</kbd> 로 검색합니다.</p>
      </div>
    </section>`;
  }

  TPC.pages = TPC.pages || {};
  TPC.pages.home = {
    title: () => 'TPC 산업·장비 기술영업 아카데미',
    render(){
      const st = D.stats();
      return html`${hero(st)}${courses()}${intro()}${shortcuts()}${dataBand()}${allModules()}`;
    },
  };
})();
