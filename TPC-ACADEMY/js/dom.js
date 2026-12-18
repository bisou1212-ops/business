/*
 * dom.js — 화면 그리기 도구.
 *  html`<p>${값}</p>`  : 값은 자동으로 이스케이프된다. 중첩된 html`` 결과와 그 배열은 그대로 들어간다.
 *  raw(문자열)          : 이스케이프 없이 넣을 때(아이콘 SVG 등 신뢰하는 값만).
 */
(function(){
  const TPC = window.TPC = window.TPC || {};
  class Safe { constructor(s){ this.s = s; } toString(){ return this.s; } }
  const ESC = { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' };
  const esc = v => String(v).replace(/[&<>"']/g, c => ESC[c]);
  const piece = v => v == null || v === false ? '' : v instanceof Safe ? v.s : Array.isArray(v) ? v.map(piece).join('') : esc(v);

  TPC.dom = {
    html(strings, ...vals){ let out = strings[0]; vals.forEach((v, i) => { out += piece(v) + strings[i + 1]; }); return new Safe(out); },
    raw: s => new Safe(String(s)),
    esc,
    $: (sel, root) => (root || document).querySelector(sel),
    $$: (sel, root) => [...(root || document).querySelectorAll(sel)],
    /** 요소 내용을 html`` 결과로 바꾼다 */
    render(node, safe){ node.innerHTML = piece(safe); return node; },
    /** 문자열을 구분자로 나눠 빈 값 제거 */
    split: (s, sep) => String(s || '').split(sep).map(x => x.trim()).filter(Boolean),
  };
})();
