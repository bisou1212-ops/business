#!/usr/bin/env node
/*
 * smoke-test.js — 실제 브라우저(Chromium)로 전체 기능을 검증한다.
 *   node tools/smoke-test.js [--original 원본.html] [--base http://localhost:8765/]
 * --base 를 주지 않으면 file:// 로 연다. 두 방식 모두 돌려 보는 것을 권장.
 * 실패가 있으면 종료 코드 1.
 */
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const BASE = (arg('--base') || 'file://' + ROOT + '/').replace(/\/?$/, '/');
const ORIGINAL = arg('--original');
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + detail : ''}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const go = async (hash, ms = 500) => { await page.goto(BASE + 'index.html' + hash); await wait(ms); };
  const frameTitle = async () => { const f = page.frames().find(x => x !== page.mainFrame() && x.url().includes('/data/modules/')); return f ? f.title() : null; };
  const hash = () => page.evaluate(() => decodeURIComponent(location.hash));

  console.log('BASE', BASE);

  /* ---------- 데이터 ---------- */
  await go('#/');
  const data = await page.evaluate(() => ({
    list: TPC.data.list.map(m => [m.code, m.title, m.url]),
    stats: TPC.data.stats(),
  }));
  check('NAV 모듈 71', data.list.length === 71, data.list.length);
  check('URL 70', data.list.filter(x => x[2]).length === 70);
  check('홈 요약 수치 (69·10·232·52·29)', [data.stats.modules, data.stats.courses, data.stats.hours, data.stats.commonHours, data.stats.hq].join() === '69,10,232,52,29', JSON.stringify(data.stats));

  /* ---------- 홈 ---------- */
  check('홈: 산업 과정 색인 10', await page.locator('.cx-item').count() === 10);
  check('홈: 히어로 이미지 로드', await page.evaluate(() => { const i = document.querySelector('.hero-figure img'); return i.complete && i.naturalWidth > 0; }));
  check('홈: 주요 기술 콘텐츠 (핸드북 2 + 바로가기 2) + 장비 해부 10', await page.locator('.kc-books a').count() === 2 && await page.locator('.shortcut').count() === 2 && await page.locator('.equip-strip a').count() === 10);
  await page.focus('.skip'); await page.keyboard.press('Enter'); await wait(300);
  check('본문 바로가기(#main)는 화면을 바꾸지 않음', await page.locator('.cx-item').count() === 10 && ['#/', ''].includes(await hash()));
  check('홈: 검색 패널은 처음에 닫힘', await page.locator('#searchPanel').isHidden());
  check('홈: 사이드바 숨김', await page.locator('#sidebar').isHidden());
  check('헤더: 홈 현재 위치 표시', await page.getAttribute('[data-nav="home"]', 'aria-current') === 'page');

  /* ---------- 메가 메뉴 ---------- */
  await page.click('#megaBtn');
  check('메가 메뉴 열림 (산업 10)', await page.locator('#mega').isVisible() && await page.locator('#mega [data-ind]').count() === 10);
  await page.keyboard.press('Escape');
  check('메가 메뉴 Esc 닫힘', await page.locator('#mega').isHidden());
  await page.click('#megaBtn'); await page.click('#mega [data-ind="disp"]'); await wait(400);
  check('메가 메뉴 → 디스플레이 과정', await hash() === '#/industry/disp');

  /* ---------- 산업 페이지 10개 ---------- */
  const inds = await page.evaluate(() => TPC.data.industries.map(x => [x.id, x.codes.length]));
  let indOk = true;
  for (const [id, n] of inds) {
    await go('#/industry/' + id, 250);
    const secs = await page.locator('.ind-sec').count();
    const rows = await page.locator('#sec-learn .mod-row').count();
    const title = await page.textContent('.page-title');
    if (secs !== 8 || rows !== n) { indOk = false; console.log('  ', id, secs, rows, title); }
  }
  check('산업 페이지 10개: 8개 섹션 + 학습 모듈 수 = NAV', indOk);
  await go('#/industry/semi');
  check('산업: 사이드바 펼침 + 과정 소개 현재 표시', await page.getAttribute('#shell', 'data-sidebar') === 'open' && await page.locator('.sb-course[aria-current="page"]').count() === 1);
  check('산업: 헤더 "산업 과정" 현재 표시', await page.locator('#megaBtn.is-current').count() === 1);
  await page.click('.local-nav a[data-scroll="sec-tpc"]'); await wait(900);
  check('산업: 섹션 이동은 주소를 바꾸지 않음', await hash() === '#/industry/semi');
  check('산업: 로컬 내비 현재 섹션 표시', await page.locator('.local-nav a.is-current').count() === 1);
  await go('#/industry/semi?sec=tpc', 900);
  check('산업: ?sec= 주소 → 해당 섹션', await page.evaluate(() => Math.abs(document.getElementById('sec-tpc').getBoundingClientRect().top) < 260));
  await page.click('#sec-learn .mod-row a >> nth=0'); await wait(600);
  check('산업 → 모듈 이동 (M0)', await hash() === '#M0' && await frameTitle() !== null);

  /* ---------- 모듈 71개 열기 + 원본 제목 비교 ---------- */
  const titles = {};
  for (const [code] of data.list) { await go('#' + code, 350); titles[code] = await frameTitle(); }
  const missing = Object.entries(titles).filter(([, t]) => !t).map(([c]) => c);
  check('모듈 71개 모두 열림', missing.length === 0, missing.join(' '));

  /* ---------- 모듈 화면 기능 ---------- */
  await go('#M5', 900);
  check('모듈: 위치 표시 6/12', (await page.textContent('.mbar-pos')).replace(/\s/g, '') === '6/12');
  check('모듈: 사이드바 레일 + 현재 단계 표시', await page.getAttribute('#shell', 'data-sidebar') === 'rail' && await page.locator('.sb-rail button.is-current').count() === 1);
  check('모듈: 과정 위치 트랙 12칸 + 현재 칸', await page.locator('#mtrack a').count() === 12 && await page.getAttribute('#mtrack a >> nth=5', 'aria-current') === 'page');
  await page.click('#mtrack a >> nth=8'); await wait(500);
  check('트랙 칸 클릭 → M8', await hash() === '#M8');
  await go('#M5', 700);
  check('모듈: 원본 URL 링크', (await page.getAttribute('.mbar a[href^="https://claude.ai/"]', 'href')) === data.list.find(x => x[0] === 'M5')[2]);
  await page.click('#mNext'); await wait(500);
  check('다음 버튼 → M6', await hash() === '#M6');
  await page.click('#mPrev'); await wait(500);
  check('이전 버튼 → M5', await hash() === '#M5');
  await page.locator('body').click({ position: { x: 5, y: 300 } }).catch(() => {});
  await page.focus('#mPrev'); await page.keyboard.press('Alt+ArrowRight'); await wait(500);
  check('Alt+→ → M6', await hash() === '#M6');
  await page.keyboard.press('Alt+ArrowLeft'); await wait(500);
  check('Alt+← → M5', await hash() === '#M5');
  await go('#MAP'); await page.keyboard.press('Alt+ArrowLeft'); await wait(400);
  check('MAP에서 이전 → 홈', ['#/', '', '#'].includes(await hash()));
  await go('#HQ');
  check('HQ: 다음 비활성 (마지막)', await page.getAttribute('#mNext', 'aria-disabled') === 'true');
  check('HQ: 원본 링크 없음 (URL 없음)', await page.locator('.mbar a[href^="https://claude.ai/"]').count() === 0);
  check('헤더: 본사 요청 현재 표시', await page.getAttribute('[data-nav="HQ"]', 'aria-current') === 'page');

  // 섹션 이동
  await go('#M5', 1200);
  await page.selectOption('#mSection', 'eq3'); await wait(1200);
  const sy = await page.frames().find(x => x.url().includes('M5.html')).evaluate(() => window.scrollY);
  check('섹션 이동 (iframe 스크롤)', sy > 300, sy);
  check('섹션 이동 주소 #M5/eq3', await hash() === '#M5/eq3');
  // 깊은 주소
  await go('#M3/feol', 1500);
  const sy2 = await page.frames().find(x => x.url().includes('M3.html')).evaluate(() => window.scrollY);
  check('깊은 주소 #M3/feol → 해당 섹션', sy2 > 200, sy2);

  // 전체 화면
  await go('#M5', 800);
  await page.click('#mFull'); await wait(500);
  const full = await page.evaluate(() => !!document.fullscreenElement || document.getElementById('viewer').classList.contains('is-full'));
  check('전체 화면 켜기', full);
  await page.click('#mFull').catch(() => {}); await wait(400);
  check('전체 화면 끄기', await page.evaluate(() => !document.fullscreenElement && !document.getElementById('viewer').classList.contains('is-full')));

  // 모듈 안 claude.ai 링크 → 오프라인 모듈
  await go('#M11', 1500);
  const f11 = page.frames().find(x => x.url().includes('M11.html'));
  const target = await f11.evaluate(() => { const a = document.querySelector('a[href^="https://claude.ai/"]'); return a && a.href; });
  const expect = data.list.find(x => x[2] === target);
  await f11.click('a[href^="https://claude.ai/"] >> nth=0'); await wait(800);
  check('모듈 안 claude.ai 링크 → 셸에서 로컬 모듈', expect && await hash() === '#' + expect[0], expect && expect[0]);

  // 테마 → iframe 전달
  await go('#M5', 1200);
  await page.click('#themeBtn'); await wait(300);
  const t1 = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  const ft1 = await page.frames().find(x => x.url().includes('M5.html')).evaluate(() => document.documentElement.getAttribute('data-theme'));
  check('테마 전환 → 셸·모듈 동일', t1 === 'light' && ft1 === 'light', `${t1}/${ft1}`);
  await page.click('#themeBtn'); await wait(300); await page.click('#themeBtn'); await wait(300);
  check('테마 한 바퀴 → 자동', await page.evaluate(() => !document.documentElement.hasAttribute('data-theme')));

  /* ---------- 검색 ---------- */
  await go('#/');
  const orig = (q) => data.list.filter(([c, t]) => (c + ' ' + t).toLowerCase().includes(q)).length;
  await page.keyboard.press('/');
  check('/ 로 검색 패널 열기', await page.locator('#searchPanel').isVisible());
  await page.fill('#spInput', '디개싱'); await wait(200);
  check('본문 검색 "디개싱" ≥ 1', await page.locator('#spResults a[href*="/"]').count() >= 1);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await wait(800);
  check('검색 결과 Enter → 모듈 섹션', /^#B\d\/\w+/.test(await hash()), await hash());
  await go('#/');
  await page.keyboard.press('Control+k');
  check('Ctrl+K 검색 패널', await page.locator('#searchPanel').isVisible());
  await page.keyboard.press('Escape');
  check('Esc 검색 패널 닫기', await page.locator('#searchPanel').isHidden());

  // 사이드바 목차 검색 (원본 규칙: 코드·제목·그룹 이름)
  await go('#/industry/semi');
  const ruleCount = q => page.evaluate(q => TPC.data.groups.reduce((s, g) => s + g.items.filter(it => (it.code + ' ' + it.title + ' ' + g.group).toLowerCase().includes(q)).length, 0), q);
  for (const q of ['m5', '반도체', '장비 해부', '종합']) {
    await page.fill('#sbFilter', q); await wait(100);
    const n = await page.locator('#sbNav li a:not(.sb-course)').count();
    check(`목차 검색 "${q}" = 원본 규칙 ${await ruleCount(q)}`, n === await ruleCount(q), n);
  }
  await page.fill('#sbFilter', '디개싱'); await wait(100);
  check('목차 검색 0건 → 본문 검색 안내', await page.locator('.sb-empty a').count() === 1);
  await page.fill('#sbFilter', '');
  // 접기·펼치기
  const tog = page.locator('.sb-toggle[data-step="STEP 2"]');
  const before = await tog.getAttribute('aria-expanded');
  await tog.click();
  check('사이드바 그룹 접기/펼치기', (await tog.getAttribute('aria-expanded')) !== before);
  await page.click('#railBtn');
  check('사이드바 → 레일', await page.getAttribute('#shell', 'data-sidebar') === 'rail');
  await page.click('#railBtn');

  // 검색 페이지·전체 모듈 필터
  await go('#/search?q=이젝터', 600);
  check('검색 페이지 결과', await page.locator('.sr-groups > li').count() >= 1);
  await go('#/modules?step=1', 500);
  check('전체 모듈: STEP 1 필터 = 12', await page.locator('#catRows tr').count() === 12);
  await page.selectOption('select[name="step"]', ''); await page.selectOption('select[name="role"]', 'equip'); await wait(200);
  const equipN = await page.evaluate(() => TPC.data.industries.reduce((s, x) => s + x.roles.equip.length, 0));
  check('전체 모듈: 학습 단계 필터 (장비 해부)', await page.locator('#catRows tr').count() === equipN, equipN);
  check('전체 모듈: 필터가 주소에 반영', (await hash()).includes('role=equip'));

  // 학습 기록 → 홈 이어서 보기
  await go('#/');
  check('학습 기록 → 홈 "이어서 보기"', (await page.textContent('.hero-cta .btn-accent')).includes('이어서'));

  // 404
  await go('#/nothing');
  check('없는 주소 안내', (await page.textContent('h1')).includes('찾을 수 없는'));
  await go('#ZZ9');
  check('없는 모듈 코드 안내', (await page.textContent('h1')).includes('찾을 수 없는'));

  /* ---------- 모바일 ---------- */
  const m = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  m.on('pageerror', e => errors.push('mobile pageerror: ' + e.message));
  await m.goto(BASE + 'index.html#/'); await wait(500);
  check('모바일: 가로 스크롤 없음 (홈)', await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await m.click('#menuBtn'); await wait(300);
  check('모바일: 메뉴 서랍 열림', await m.evaluate(() => document.body.classList.contains('drawer-open')) && await m.locator('#sidebar').isVisible());
  for (let i = 0; i < 80; i++) await m.keyboard.press('Tab');
  check('모바일: 서랍 안에 포커스 가둠', await m.evaluate(() => document.getElementById('sidebar').contains(document.activeElement)));
  await m.keyboard.press('Escape'); await wait(300);
  check('모바일: Esc 로 서랍 닫힘', await m.evaluate(() => !document.body.classList.contains('drawer-open')));
  await m.goto(BASE + 'index.html#/industry/batt'); await wait(500);
  check('모바일: 가로 스크롤 없음 (산업)', await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await m.goto(BASE + 'index.html#B3'); await wait(800);
  check('모바일: 하단 이전·다음 바', await m.locator('#mbottom').isVisible());
  await m.click('#mbottom a >> nth=1'); await wait(500);
  check('모바일: 하단 다음 → B4', await m.evaluate(() => location.hash) === '#B4');

  /* ---------- 원본 HTML과 비교 ---------- */
  if (ORIGINAL) {
    const o = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await o.goto('file://' + path.resolve(ORIGINAL)); await wait(500);
    const oList = await o.evaluate(() => LIST.map(m => [m.code, m.title, m.url]));
    check('원본 NAV 목록 == 신규 목록 (코드·제목·URL·순서)', JSON.stringify(oList) === JSON.stringify(data.list));
    let diff = [];
    for (const [code] of oList) {
      await o.evaluate(c => show(LIST.findIndex(x => x.code === c)), code); await wait(150);
      const f = o.frames().find(x => x !== o.mainFrame());
      const ot = f ? await f.title() : null;
      if (ot !== titles[code]) diff.push(`${code}: ${ot} ≠ ${titles[code]}`);
    }
    check('원본 vs 신규: 모듈 71개 화면 제목 일치', diff.length === 0, diff.slice(0, 3).join(' | '));
    // 원본 검색 규칙 결과 수
    for (const q of ['M5', '반도체', '장비']) {
      await o.fill('#q', q); await wait(80);
      const on = await o.locator('nav a').count();
      await page.goto(BASE + 'index.html#/industry/semi'); await wait(200);
      await page.fill('#sbFilter', q); await wait(80);
      const nn = await page.locator('#sbNav li a:not(.sb-course)').count();
      check(`원본 vs 신규: 목차 검색 "${q}" 결과 수`, on === nn, `${on} / ${nn}`);
    }
    await o.close();
  }

  check('콘솔·페이지 오류 0', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
  const fail = results.filter(r => !r.ok).length;
  console.log(`\n${results.length}개 중 ${results.length - fail}개 통과${fail ? `, ${fail}개 실패` : ''}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
