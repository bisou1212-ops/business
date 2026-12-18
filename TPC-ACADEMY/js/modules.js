/*
 * modules.js — 모듈 본문(data/modules/<code>.html)을 찾고 화면에 띄운다.
 * 원본 단일 파일판은 본문을 base64로 품고 Blob URL로 열었지만,
 * 이 판은 모듈마다 실제 HTML 파일이 있으므로 iframe에 경로를 바로 넣는다.
 */
(function(){
  const TPC = window.TPC;
  const DIR = 'data/modules/';

  TPC.modules = {
    /** 모듈 코드 → 본문 HTML 경로 */
    path(code){ return DIR + encodeURIComponent(code) + '.html'; },

    /** iframe에 모듈을 연다. onKey: 모듈 화면 안에서 누른 키를 상위로 넘길 함수 */
    load(frame, code, onKey){
      frame.onload = () => {
        // 같은 출처(웹 서버로 열었을 때)라면 모듈 안에서도 Alt+←/→가 동작하도록 키를 넘긴다.
        // file:// 로 열면 브라우저가 접근을 막으므로 조용히 넘어간다.
        try { frame.contentDocument.addEventListener('keydown', onKey); } catch(_) {}
      };
      frame.src = this.path(code);
    },

    unload(frame){
      frame.onload = null;
      frame.removeAttribute('src');
    },

    /** 모듈만 새 탭으로 연다 (인쇄·전체 화면용) */
    openInNewTab(code){
      const url = this.path(code);
      const w = window.open(url, '_blank');
      if(!w) location.href = url;
    }
  };
})();
