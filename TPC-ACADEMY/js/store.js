/*
 * store.js — 브라우저에 남기는 설정과 학습 기록 (localStorage). 저장이 막힌 환경에서도 오류 없이 동작한다.
 *  theme: 'auto' | 'light' | 'dark'
 *  rail : 모듈 화면에서 사이드바를 접어 둘지
 *  progress: { visited: {코드: 시각}, last: 코드 }
 */
(function(){
  const KEY = 'tpc-academy.v1';
  let state = { theme: 'auto', rail: true, groups: {}, progress: { visited: {}, last: null } };
  try { Object.assign(state, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (_) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) {} };

  TPC.store = {
    get: k => state[k],
    set(k, v){ state[k] = v; save(); },
    visit(code){ state.progress.visited[code] = Date.now(); state.progress.last = code; save(); },
    visited: code => !!state.progress.visited[code],
    last: () => state.progress.last,
    visitedCount: codes => codes.filter(c => state.progress.visited[c]).length,
    clearProgress(){ state.progress = { visited: {}, last: null }; save(); },
  };
})();
