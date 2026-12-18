/*
 * modules.js — 모듈 본문(data/modules/<code>.html) 불러오기와 모듈과의 통신.
 * 모듈 안의 js/module-bridge.js 와 postMessage 로 이야기한다 (file:// 에서도 동작).
 */
(function(){
  const DIR = 'data/modules/';
  let frame = null, handlers = {};

  const send = msg => { if (frame && frame.contentWindow) frame.contentWindow.postMessage(Object.assign({ source: 'tpc-shell' }, msg), '*'); };

  window.addEventListener('message', e => {
    const d = e.data || {};
    if (d.source !== 'tpc-module' || !frame || e.source !== frame.contentWindow) return;
    if (d.type === 'tpc:ready') send({ type: 'tpc:theme', theme: TPC.store.get('theme') });
    (handlers[d.type] || []).forEach(fn => fn(d));
  });

  /* 한 파일 배포판(tools/build-offline.py)에서는 모듈 HTML이 window.TPC_BUNDLE 안에 문자열로 들어 있다.
     처음 열 때 브리지·테마·글꼴을 채워 메모리 안의 페이지(blob URL)로 만든다. 원본 단일 파일과 같은 방식. */
  const B = window.TPC_BUNDLE, blobs = {};
  function blobUrl(code){
    if (!blobs[code]) {
      const h = B.modules[code]
        .replace(/<!--tpc-bridge-->[\s\S]*?<!--\/tpc-bridge-->/, () => '<style>' + B.theme + '</style><script>' + B.bridge + '<\/script>')
        .split('../../assets/fonts/PretendardTPC.woff2').join(B.font);
      blobs[code] = URL.createObjectURL(new Blob([h], { type: 'text/html;charset=utf-8' }));
    }
    return blobs[code];
  }

  TPC.modules = {
    path: code => B ? blobUrl(code) : DIR + encodeURIComponent(code) + '.html',
    /** 모듈 → 셸 메시지 구독: on('tpc:section', fn) */
    on(type, fn){ (handlers[type] = handlers[type] || []).push(fn); },
    attach(el){ frame = el; },
    load(code, section){
      const url = this.path(code) + (section ? '#' + encodeURIComponent(section) : '');
      if (frame.dataset.code === code) { if (section) send({ type: 'tpc:goto', id: section }); return; }
      frame.dataset.code = code;
      frame.src = url;
    },
    unload(){ if (frame) { frame.removeAttribute('src'); delete frame.dataset.code; } },
    goto(id){ send({ type: 'tpc:goto', id }); },
    theme(theme){ send({ type: 'tpc:theme', theme }); },
    openInNewTab(code){
      const url = this.path(code);
      const w = window.open(url, '_blank');
      if (w) w.opener = null; else location.href = url;
    },
  };
})();
