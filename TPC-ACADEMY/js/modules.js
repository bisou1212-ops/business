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

  TPC.modules = {
    path: code => DIR + encodeURIComponent(code) + '.html',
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
