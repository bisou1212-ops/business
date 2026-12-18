/*
 * charts.js — 데이터 시각화 (인라인 SVG·HTML, 라이브러리 없음). DESIGN_SYSTEM §7.
 */
(function(){
  const { html } = TPC.dom;
  const LV = ['초급', '중급', '고급'];
  const MAT = ['공압', '진공', '전동·모션', '로봇·그리퍼'];

  TPC.charts = {
    LV, MAT,
    /** 학습 수준 배분 100% 누적 막대 */
    levelBar(lv, compact){
      const sum = lv.reduce((a, b) => a + b, 0) || 1;
      const label = LV.map((n, i) => `${n} ${lv[i]}시간`).join(', ');
      return html`<span class="lvbar ${compact ? 'is-compact' : ''}" role="img" aria-label="학습 수준 배분: ${label}">
        ${lv.map((v, i) => html`<span class="lv lv-${i + 1}" style="flex-grow:${v / sum}" title="${LV[i]} ${v}h"></span>`)}
      </span>${compact ? '' : html`<span class="lvlegend">${LV.map((n, i) => html`<span><i class="lv-${i + 1}"></i>${n} <b class="num">${lv[i]}h</b></span>`)}</span>`}`;
    },

    /** 가로 막대 (값 라벨은 막대 끝) */
    bars(rows, { unit = 'h', highlight, caption } = {}){
      const max = Math.max(...rows.map(r => r.value));
      return html`<figure class="bars">
        ${caption ? html`<figcaption>${caption}</figcaption>` : ''}
        <ol role="list">${rows.map(r => html`<li class="${r.id === highlight ? 'is-hl' : ''}">
          ${r.href ? html`<a class="bar-label" href="${r.href}">${r.label}</a>` : html`<span class="bar-label">${r.label}</span>`}
          <span class="bar-track"><span class="bar-fill" style="--w:${(r.value / max * 100).toFixed(1)}%"></span></span>
          <span class="bar-value num">${r.value}${unit}</span>
        </li>`)}</ol>
      </figure>`;
    },

    /** 점 매트릭스 (1–3) */
    dots(v){ return html`<span class="dots" role="img" aria-label="${v} / 3">${[1, 2, 3].map(i => html`<i class="${i <= v ? 'on' : ''}"></i>`)}</span>`; },

    matrix(inds, { highlight } = {}){
      return html`<div class="table-wrap"><table class="matrix">
        <caption class="sr-only">산업별 공통기술 비중 (●가 많을수록 비중이 큼, 3단계)</caption>
        <thead><tr><th scope="col">STEP</th><th scope="col">산업</th>${MAT.map((m, i) => html`<th scope="col" class="${i < 2 ? 'is-tpc' : ''}">${m}</th>`)}</tr></thead>
        <tbody>${inds.map(x => html`<tr class="${x.id === highlight ? 'is-hl' : ''}">
          <td class="num muted">${String(x.step).padStart(2, '0')}</td>
          <th scope="row"><a href="${TPC.router.href('industry', x.id)}">${x.name}</a></th>
          ${x.mat.map(v => html`<td>${TPC.charts.dots(v)}</td>`)}
        </tr>`)}</tbody></table></div>`;
    },
  };
})();
