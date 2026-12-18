/*
 * app.js — 시작점. 상태(현재 모듈)와 화면 전환, 홈 화면, 주소(#코드) 연동.
 * 불러오는 순서: data/curriculum.js → modules.js → search.js → navigation.js → app.js
 */
(function(){
  const TPC = window.TPC;
  const C = TPC.curriculum;
  const $ = id => document.getElementById(id);

  // 모든 모듈을 한 줄로 편 목록 (이전/다음 순서)
  const LIST = [];
  C.groups.forEach(g => g.items.forEach(it => LIST.push(Object.assign({ step: g.step, key: g.key, group: g.group }, it))));
  const indexOf = code => LIST.findIndex(x => x.code === code);

  let cur = -1;

  function renderHome(){
    const n = LIST.filter(x => x.code !== 'HQ' && x.code !== 'MAP').length;
    const ind = C.groups.filter(g => /^STEP ([1-9]|10)$/.test(g.step)).length;
    $('home').innerHTML = `<h1>TPC 산업·장비 기술영업 아카데미</h1>
  <p class="lede">산업에서 공정, 장비, 부품, TPC 적용, 고객·영업까지 이어지는 학습 자료를 한곳에 모았습니다. 인터넷 없이 열리고 퀴즈 채점과 계산기도 그대로 동작합니다.</p>
  <dl class="tblock"><div><dt>학습 모듈</dt><dd>${n}개</dd></div><div><dt>산업 과정</dt><dd>${ind}개 완료</dd></div><div><dt>공통기술</dt><dd>핸드북 2</dd></div><div><dt>본사 요청</dt><dd>누적 ${C.stats.hqRequests}건</dd></div><div><dt>기준일</dt><dd>${C.updated}</dd></div></dl>
  <div class="courses">` +
      C.groups.map(g => `<div class="course" style="--c:var(--${g.key})"><span class="st">${g.step}</span><h2>${g.group}<small>${g.items.length}개 모듈</small></h2><div class="mods">${g.items.map(it => `<a href="#${it.code}" data-c="${it.code}"><i>${it.code}</i>${it.title}</a>`).join('')}</div></div>`).join('') +
      `</div><p class="note">각 모듈의 출처 링크는 인터넷이 연결되어 있을 때 열립니다. Alt+← / Alt+→로 이전·다음 모듈로 이동합니다.</p>`;
  }

  /** i = -1 이면 홈, 그 밖에는 LIST[i] 모듈 */
  function show(i, push){
    cur = i;
    const frame = $('frame');
    if(i < 0){
      TPC.modules.unload(frame);
      frame.hidden = true; $('home').hidden = false;
      $('cur').textContent = '홈';
    } else {
      const m = LIST[i];
      $('home').hidden = true; frame.hidden = false;
      TPC.modules.load(frame, m.code, onKey);
      $('cur').innerHTML = `<small>${m.code}</small>${m.title}`;
      $('cur').style.setProperty('--c', `var(--${m.key})`);
    }
    TPC.navigation.updateButtons(i, LIST.length);
    TPC.navigation.render($('q').value, i < 0 ? null : LIST[i].code);
    TPC.navigation.closeMenu();
    if(push !== false) history.replaceState(null, '', i < 0 ? '#' : '#' + LIST[i].code);
    document.title = (i < 0 ? '' : LIST[i].code + ' ' + LIST[i].title + ' — ') + 'TPC 아카데미';
  }

  const go = d => show(Math.max(-1, Math.min(cur + d, LIST.length - 1)));
  const onKey = TPC.navigation.keyHandler(go);

  // 이벤트
  document.addEventListener('click', e => {
    const a = e.target.closest('[data-c]');
    if(!a) return;
    e.preventDefault();
    show(indexOf(a.dataset.c));
  });
  document.addEventListener('keydown', onKey);
  $('prev').onclick = () => go(-1);
  $('next').onclick = () => go(+1);
  $('brand').onclick = () => show(-1);
  $('menu').onclick = () => TPC.navigation.toggleMenu();
  $('pop').onclick = () => { if(cur >= 0) TPC.modules.openInNewTab(LIST[cur].code); };
  TPC.search.bind($('q'), v => TPC.navigation.render(v, cur < 0 ? null : LIST[cur].code));

  // 시작
  renderHome();
  show(indexOf(decodeURIComponent(location.hash.slice(1))), false);
})();
