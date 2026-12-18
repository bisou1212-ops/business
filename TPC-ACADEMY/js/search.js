/*
 * search.js — 검색.
 *  modules(q) : 기존 규칙 그대로 — 모듈 코드·제목·그룹 이름 부분 일치 (원본 F2)
 *  body(q)    : 본문 색인(data/search-index.js)의 소제목·목차·용어에서 찾기 (신규)
 */
(function(){
  const norm = q => (q || '').trim().toLowerCase();
  const IDX = TPC.searchIndex || [];

  TPC.search = {
    normalize: norm,
    /** 원본과 같은 일치 규칙 */
    matches(item, group, q){
      if (!q) return true;
      return (item.code + ' ' + item.title + ' ' + group.group).toLowerCase().includes(q);
    },
    modules(q){
      q = norm(q); if (!q) return [];
      return TPC.data.list.filter(m => TPC.search.matches(m, m, q));
    },
    body(q, limit){
      q = norm(q); if (q.length < 2) return [];
      const out = [];
      IDX.forEach(rec => {
        rec.e.forEach(([id, label]) => { if (label.toLowerCase().includes(q)) out.push({ code: rec.c, id, label, kind: '소제목' }); });
        rec.t.forEach(term => { if (term.toLowerCase().includes(q)) out.push({ code: rec.c, id: 'terms', label: term, kind: '용어' }); });
      });
      // 같은 모듈·같은 섹션 중복 제거
      const seen = new Set();
      const uniq = out.filter(r => { const k = r.code + '/' + r.id + '/' + r.label; if (seen.has(k)) return false; seen.add(k); return true; });
      return limit ? uniq.slice(0, limit) : uniq;
    },
    /** 일치 부분 강조 */
    mark(text, q){
      const { html, esc } = TPC.dom; q = norm(q);
      const i = q ? text.toLowerCase().indexOf(q) : -1;
      if (i < 0) return esc(text);
      return html`${text.slice(0, i)}<mark>${text.slice(i, i + q.length)}</mark>${text.slice(i + q.length)}`;
    },
  };
})();
