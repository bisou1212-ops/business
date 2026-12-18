/*
 * search.js — 목차 검색. 모듈 코드·제목·단계 이름에서 찾는다.
 */
(function(){
  const TPC = window.TPC;

  TPC.search = {
    normalize(q){ return (q || '').trim().toLowerCase(); },

    /** 검색어 q(정규화된 값)가 모듈에 맞으면 true */
    matches(item, group, q){
      if(!q) return true;
      return (item.code + ' ' + item.title + ' ' + group.group).toLowerCase().includes(q);
    },

    /** 검색창 입력이 바뀔 때마다 onChange(검색어) 호출 */
    bind(input, onChange){
      input.addEventListener('input', () => onChange(input.value));
    }
  };
})();
