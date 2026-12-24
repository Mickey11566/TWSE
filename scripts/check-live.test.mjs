// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findProblems } from './check-live.mjs';

/** 每個市場 600 檔；count 檔改成 patch 的樣子 */
const stocks = (count = 0, patch = {}) =>
  ['TWSE', 'TPEX'].flatMap((market, m) =>
    Array.from({ length: 600 }, (_, i) => ({ code: String(1101 + m * 4000 + i), market, date: '2026-12-24', foreign_ratio: 20, change_20: 0.3, ...(i < count ? patch : {}) })),
  );
const data = (patch = {}) => ({
  market: '2026/12/24',
  plan: { dataDate: '2026/12/24' },
  trades: { dataDate: '2026/12/24' },
  report: '<p>報表日期: 2026-12-24</p>',
  meta: { date: '2026-12-24', final: true, foreign_date: '2026-12-24' },
  stocks: stocks(),
  mainForce: { date: '2026-12-24', windows: { 5: Array.from({ length: 25 }, (_, i) => ({ code: String(2300 + i), days: 5 })) } },
  signals: { date: '2026-12-24', inst_final: true },
  chips: { weeks: ['2026/12/11', '2026/12/18'] },
  revenue: { months: ['2026/10', '2026/11'] },
  ...patch,
});

test('都正常時沒有問題；休市日各來源停在同一天也算正常', () => {
  assert.deepEqual(findProblems(data()), []);
  assert.deepEqual(findProblems(data({ market: '' })), []); // 大盤讀不到，只比各來源之間
});

test('某個來源落後、讀不到日期，或全部落後大盤，都會說是哪一個', () => {
  assert.deepEqual(findProblems(data({ signals: { date: '2026-12-23', inst_final: true } })), ['鉅額權證只到 2026/12/23，最近的交易日是 2026/12/24']);
  assert.deepEqual(findProblems(data({ report: '改版了' })), ['AI 報表只到 （讀不到日期），最近的交易日是 2026/12/24']);
  assert.equal(findProblems(data({ market: '2026/12/28' })).length, 6);
});

test('還是初版', () => {
  const problems = findProblems(data({ meta: { date: '2026-12-24', final: false, foreign_date: '2026-12-23' }, signals: { date: '2026-12-24', inst_final: false } }));
  assert.deepEqual(problems.map((p) => p.slice(0, 4)), ['法人資料', '鉅額權證']);
});

test('抓不到卻當成 0：外資持股整批是 0、標籤整批大賣', () => {
  const problems = findProblems(data({ stocks: stocks(400, { foreign_ratio: 0, change_20: -30 }) }));
  assert.equal(problems.length, 4);
  assert.match(problems[0], /上市有 67% 的股票外資持股是 0/);
  assert.match(problems[1], /上市有 67% 的股票標成大買或大賣/);
  assert.deepEqual(findProblems(data({ stocks: stocks(60, { foreign_ratio: 0, change_20: 5 }) })), []); // 少數幾檔是正常的
  assert.equal(findProblems(data({ stocks: [] })).length, 6); // 整份是空的
});

test('主力缺天數、籌碼和營收太舊', () => {
  const split = [{ code: '2317', days: 4 }, { code: '2317', days: 1 }]; // 同一檔拆成兩筆，要加起來
  assert.match(findProblems(data({ mainForce: { date: '2026-12-24', windows: { 5: split } } }))[0], /只有 1 檔天數完整/);
  assert.match(findProblems(data({ chips: { weeks: ['2026/12/04'] } }))[0], /籌碼只到 2026\/12\/04/);
  assert.match(findProblems(data({ revenue: { months: ['2026/10'] } }))[0], /應該有 2026\/11/);
});
