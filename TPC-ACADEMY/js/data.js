/*
 * data.js — 데이터 조회 도구. 원본 데이터(curriculum, industries, meta)는 읽기만 한다.
 */
(function(){
  const C = TPC.curriculum, I = TPC.industries, M = TPC.meta;

  // NAV 순서대로 편 목록 — 이전/다음의 기준
  const LIST = [];
  C.groups.forEach((g, gi) => g.items.forEach(it => LIST.push(Object.assign({ step: g.step, key: g.key, group: g.group, gi }, it))));
  const BY_CODE = Object.fromEntries(LIST.map((m, i) => [m.code, Object.assign(m, { index: i })]));
  const BY_URL = Object.fromEntries(LIST.filter(m => m.url).map(m => [m.url, m.code]));

  const IND = I.industries.map(x => Object.assign({}, x, { stepName: 'STEP ' + x.step }));
  const IND_BY_ID = Object.fromEntries(IND.map(x => [x.id, x]));
  const IND_BY_STEP = Object.fromEntries(IND.map(x => [x.stepName, x]));
  const ROLE_NAME = Object.fromEntries(I.roles);
  const ROLE_OF = {};
  IND.forEach(x => Object.entries(x.roles).forEach(([r, cs]) => cs.forEach(c => { ROLE_OF[c] = r; })));

  /** 모듈 요약표에서 '학습 약 3h' → 3 */
  const hoursOf = code => {
    const f = (M.modules[code] && M.modules[code].facts || []).find(x => x[0] === '학습');
    const m = f && f[1].match(/([\d.]+)\s*h/);
    return m ? parseFloat(m[1]) : null;
  };

  TPC.data = {
    list: LIST,
    groups: C.groups,
    updated: C.updated,
    module: code => BY_CODE[code],
    meta: code => M.modules[code] || { facts: [], toc: [], goals: [] },
    codeByUrl: url => BY_URL[url] || BY_URL[String(url).replace(/[?#].*$/, '')],
    industries: IND,
    industry: id => IND_BY_ID[id],
    industryOfModule: code => BY_CODE[code] && IND_BY_STEP[BY_CODE[code].step],
    industryByStep: step => IND_BY_STEP[step],
    layers: I.layers,
    common: I.common,
    roles: I.roles,
    roleName: r => ROLE_NAME[r],
    roleOf: code => ROLE_OF[code],
    grades: I.grades,
    gradeNote: I.gradeNote,
    hq: M.hq,
    hqFor: industry => M.hq.filter(r => industry.codes.some(c => c[0] === r.prefix)),
    hoursOf,
    /** 같은 그룹 안 위치 */
    position(code){
      const m = BY_CODE[code]; const g = C.groups[m.gi];
      return { index: g.items.findIndex(x => x.code === code) + 1, total: g.items.length, group: g };
    },
    /** 화면에 쓰는 요약 수치 — 모두 데이터에서 계산 */
    stats(){
      const learn = LIST.filter(x => x.code !== 'HQ' && x.code !== 'MAP');
      return {
        modules: learn.length,
        courses: IND.length,
        hours: IND.reduce((s, x) => s + x.hours, 0),
        commonHours: I.common.reduce((s, x) => s + x.hours, 0),
        handbooks: LIST.filter(x => x.step === 'STEP 11').length,
        hq: M.hq.length,
        hqWaiting: M.hq.filter(r => r.status.startsWith('대기')).length,
        updated: C.updated,
      };
    },
  };
})();
