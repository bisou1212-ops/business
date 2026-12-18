/*
 * navigation.js — 왼쪽 목차 그리기, 이전/다음, 모바일 목차 열기, 단축키
 */
(function(){
  const TPC = window.TPC;
  const $ = id => document.getElementById(id);

  TPC.navigation = {
    /** 목차를 다시 그린다. currentCode: 강조할 모듈 코드 */
    render(filter, currentCode){
      const q = TPC.search.normalize(filter);
      const html = TPC.curriculum.groups.map(g => {
        const its = g.items.filter(it => TPC.search.matches(it, g, q));
        if(!its.length) return '';
        return `<div style="--c:var(--${g.key})"><div class="grp"><span>${g.step} · ${g.group}</span><span>${g.items.length}</span></div>` +
          its.map(it => `<a href="#${it.code}" data-c="${it.code}" class="${it.code === currentCode ? 'on' : ''}"><i>${it.code}</i><span>${it.title}</span></a>`).join('') +
          '</div>';
      }).join('');
      $('nav').innerHTML = html || '<p class="nav-empty">검색 결과가 없습니다.</p>';
    },

    /** 이전·다음 버튼 상태 */
    updateButtons(index, total){
      $('prev').disabled = index === -1;
      $('next').disabled = index >= total - 1;
    },

    closeMenu(){ document.body.classList.remove('open'); },
    toggleMenu(){ document.body.classList.toggle('open'); },

    /** Alt+← / Alt+→ 처리기를 만든다 */
    keyHandler(go){
      return e => {
        if(e.target && e.target.tagName === 'INPUT') return;
        if(!e.altKey) return;
        if(e.key === 'ArrowRight'){ e.preventDefault(); go(+1); }
        if(e.key === 'ArrowLeft'){ e.preventDefault(); go(-1); }
      };
    }
  };
})();
