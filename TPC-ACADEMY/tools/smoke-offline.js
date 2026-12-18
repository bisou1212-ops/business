#!/usr/bin/env node
/*
 * smoke-offline.js — 한 파일 배포판(dist/…오프라인.html)을 인터넷을 막은 상태로 열어 검사한다.
 *   node tools/smoke-offline.js [배포판 경로]
 * 폴더판(index.html)과 모듈 71개 제목, 화면 동작이 같은지 비교한다. 실패가 있으면 종료 코드 1.
 */
const path = require('path');
const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..');
const FILE = path.resolve(process.argv[2] || path.join(ROOT, 'dist', 'TPC_기술영업_아카데미_오프라인.html'));
const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + detail : ''}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const blocked = [];
  await ctx.route(/^https?:/, r => { blocked.push(r.request().url()); r.abort(); });   // 인터넷 차단
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const url = 'file://' + FILE;
  const go = async (h, ms = 500) => { await page.goto(url + h); await wait(ms); };
  const frame = () => page.frames().find(f => f !== page.mainFrame());
  const hash = () => page.evaluate(() => decodeURIComponent(location.hash));

  // 폴더판 기준값
  const ref = await browser.newPage();
  await ref.goto('file://' + ROOT + '/index.html#/'); await wait(400);
  const list = await ref.evaluate(() => TPC.data.list.map(m => [m.code, m.title, m.url]));
  await ref.close();

  await go('#/', 800);
  check('파일 하나만 사용 (외부 파일 요청 없음)', await page.evaluate(() => performance.getEntriesByType('resource').filter(r => !/^(data|blob):/.test(r.name)).length === 0));
  check('목록·URL이 폴더판과 같음', JSON.stringify(await page.evaluate(() => TPC.data.list.map(m => [m.code, m.title, m.url]))) === JSON.stringify(list));
  check('홈: 히어로 도면 표시', await page.evaluate(() => { const i = document.querySelector('.hero-figure img'); return i.complete && i.naturalWidth > 0; }));
  check('홈: Pretendard 글꼴 적용', await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px "Pretendard TPC"'); }));
  check('홈: 산업 과정 10', await page.locator('.cx-item').count() === 10);

  // 모듈 71개
  const bad = [];
  for (const [code, title] of list) {
    await go('#' + code, 300);
    const f = frame(); const t = f && await f.title().catch(() => null);
    if (!t) bad.push(code);
  }
  check('모듈 71개 모두 열림', bad.length === 0, bad.join(' '));

  await go('#M5', 1200);
  const f5 = frame();
  check('모듈 안 글꼴 적용', await f5.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px "Pretendard TPC"'); }));
  check('모듈 테마 브리지 적용 (바탕색)', await f5.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ground').trim().toUpperCase()) === '#F4F6F8');
  check('위치 6/12 · 트랙 12칸', (await page.textContent('.mbar-pos')).replace(/\s/g, '') === '6/12' && await page.locator('#mtrack a').count() === 12);
  await page.click('#mNext'); await wait(500);
  check('다음 → M6', await hash() === '#M6');
  await page.focus('#mPrev'); await page.keyboard.press('Alt+ArrowLeft'); await wait(500);
  check('Alt+← → M5', await hash() === '#M5');
  await page.selectOption('#mSection', 'eq3'); await wait(1200);
  check('섹션 이동', await frame().evaluate(() => scrollY) > 300);
  await page.click('#themeBtn'); await wait(300);
  check('테마 → 모듈 전달', await frame().evaluate(() => document.documentElement.getAttribute('data-theme')) === 'light');
  await page.click('#themeBtn'); await page.click('#themeBtn'); await wait(200);

  await go('#M11', 1500);
  const target = await frame().evaluate(() => { const a = document.querySelector('a[href^="https://claude.ai/"]'); return a && a.href; });
  await frame().click('a[href^="https://claude.ai/"] >> nth=0'); await wait(800);
  const exp = list.find(x => x[2] === target);
  check('모듈 안 claude.ai 링크 → 오프라인 모듈', exp && await hash() === '#' + exp[0], exp && exp[0]);

  const [popup] = await Promise.all([ctx.waitForEvent('page'), (async () => { await go('#H1', 900); await page.click('#mPop'); })()]);
  await wait(800);
  check('새 탭으로 모듈 열기', (await popup.title()).length > 0, await popup.title());
  await popup.close();

  await go('#/industry/batt', 600);
  check('산업 페이지 8개 섹션', await page.locator('.ind-sec').count() === 8);
  await go('#/', 400);
  await page.keyboard.press('/'); await page.fill('#spInput', '디개싱'); await wait(200);
  check('본문 검색 "디개싱"', await page.locator('#spResults a[href*="/"]').count() >= 1);

  check('인터넷 요청 시도 없음', blocked.length === 0, blocked.slice(0, 3).join(' '));
  check('콘솔·페이지 오류 0', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const fail = results.filter(x => !x).length;
  console.log(`\n${results.length}개 중 ${results.length - fail}개 통과${fail ? `, ${fail}개 실패` : ''}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
