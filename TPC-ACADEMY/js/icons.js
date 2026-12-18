/*
 * icons.js — 인라인 SVG 아이콘 (24px 격자, 선 1.75). file:// 에서는 외부 SVG <use>가 막혀 인라인으로 둔다.
 * TPC.icon('search') → SVG 문자열(raw)
 */
(function(){
  const P = {
    search:'<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    menu:'<path d="M4 7h16M4 12h16M4 17h16"/>',
    close:'<path d="M6 6l12 12M18 6L6 18"/>',
    prev:'<path d="M15 6l-6 6 6 6"/>',
    next:'<path d="M9 6l6 6-6 6"/>',
    down:'<path d="M6 9l6 6 6-6"/>',
    external:'<path d="M14 5h5v5M19 5l-8 8M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4"/>',
    newtab:'<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 9h16"/>',
    expand:'<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    shrink:'<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
    sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon:'<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    auto:'<circle cx="12" cy="12" r="8"/><path d="M12 4v16" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
    check:'<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    clock:'<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
    layers:'<path d="M12 4l8 4-8 4-8-4z"/><path d="M4 12l8 4 8-4M4 16l8 4 8-4"/>',
    map:'<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
    book:'<path d="M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h10"/>',
    inbox:'<path d="M4 13l2-8h12l2 8v6H4z"/><path d="M4 13h5l1 2h4l1-2h5"/>',
    grid:'<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
    sidebar:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    arrow:'<path d="M5 12h14M13 6l6 6-6 6"/>',
    list:'<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
    home:'<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-6h4v6"/>',
    /* 산업 픽토그램 */
    'ind-semi':'<circle cx="12" cy="12" r="8"/><path d="M8 8h8v8H8z"/><path d="M8 12h8M12 8v8"/>',
    'ind-disp':'<rect x="3" y="5" width="18" height="12" rx="1.5"/><path d="M9 20h6M12 17v3"/>',
    'ind-batt':'<rect x="7" y="5" width="10" height="16" rx="2"/><path d="M10 3h4v2M10 11h4M12 9v4"/>',
    'ind-pcb':'<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M8 8h3v3H8zM14 14h2v2h-2zM11 9.5h4v4.5M8 14v2"/>',
    'ind-fa':'<path d="M5 20h8M9 20v-4l3-5 5-2"/><circle cx="12" cy="11" r="1.6"/><path d="M17 9l2 2M17 9l1-3"/>',
    'ind-auto':'<path d="M4 15l2-5h10l3 5v3H4z"/><circle cx="8" cy="18" r="1.8"/><circle cx="16" cy="18" r="1.8"/><path d="M7.5 10l1.5-3h5l2 3"/>',
    'ind-logi':'<path d="M3 17h18"/><circle cx="6" cy="19" r="1.4"/><circle cx="12" cy="19" r="1.4"/><circle cx="18" cy="19" r="1.4"/><rect x="5" y="9" width="6" height="8"/><rect x="13" y="11" width="6" height="6"/>',
    'ind-mach':'<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
    'ind-food':'<path d="M9 3h6v3l2 3v11a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V9l2-3z"/><path d="M7 13h10"/>',
    'ind-ener':'<path d="M3 17l3-9h12l3 9z"/><path d="M7.5 8l-1 9M12 8v9M16.5 8l1 9M4.5 12.5h15"/><path d="M12 17v4"/>',
  };
  window.TPC = window.TPC || {};
  TPC.icon = (name, cls) => TPC.dom.raw(
    `<svg class="icon ${cls || ''}" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${P[name] || ''}</svg>`);
})();
