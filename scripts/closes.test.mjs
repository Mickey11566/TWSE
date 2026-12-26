// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCloses, addRecent, CLOSES_FILES, joinCloses, keepClosesFrom, newListings, splitCloses } from './closes.mjs';

/** 某一檔的行情；開盤比收盤低 1 元 */
const bar = (close) => ({ open: close - 1, high: close + 1, low: close - 2, close });
/** 一天的行情：1000～2599 收盤都是 50 元，再加上 more */
const day = (more = []) => new Map([...Array.from({ length: 1600 }, (_, i) => [String(1000 + i), 50]), ...more].map(([code, close]) => [code, bar(close)]));
const SAVED = { days: ['2026/12/21', '2026/12/23'], closes: { 2330: [100, 102], 3498: [30, null] } };

test('加上新的一天；沒有成交的是 null，新上市的前面補 null，ETF 不收', () => {
  const { days, closes } = addCloses(SAVED, '2026/12/24', day([['2330', 103], ['6999', 80], ['0050', 90], ['9999', 0]]));
  assert.deepEqual(days, ['2026/12/21', '2026/12/23', '2026/12/24']);
  assert.deepEqual([closes[2330], closes[3498], closes[6999]], [[100, 102, 103], [30, null, null], [null, null, 80]]);
  assert.deepEqual([closes['0050'], closes[9999]], [undefined, undefined]);
  assert.deepEqual(SAVED.closes[2330], [100, 102]); // 原本的沒有動到
});

test('中間漏掉的日子插回原本的位置；檔數太少的是資料不對', () => {
  const { days, closes } = addCloses(SAVED, '2026/12/22', day([['2330', 101]]));
  assert.deepEqual([days, closes[2330]], [['2026/12/21', '2026/12/22', '2026/12/23'], [100, 101, 102]]);
  assert.throws(() => addCloses(SAVED, '2026/12/24', new Map([['2330', bar(103)]])), /只有 1 檔/);
});

test('分成 10 份再合起來要一樣；少一份或日期不同就不用', () => {
  const files = splitCloses(SAVED);
  assert.deepEqual(files.map((f) => Object.keys(f.closes)).flat(), ['2330', '3498']);
  assert.deepEqual(Object.keys(files[CLOSES_FILES.indexOf('closes-8.json')].closes), ['3498']);
  assert.deepEqual(joinCloses(files), { ...SAVED, recentDays: [], recent: {}, listed: {} });
  const full = { ...SAVED, recentDays: ['2026/12/23'], recent: { 2330: [[101, 103, 100]] }, listed: { 3498: '2026/12/21' } };
  assert.deepEqual(joinCloses(splitCloses(full)), full);
  assert.equal(joinCloses(files.with(3, null)), null);
  assert.equal(joinCloses(files.with(3, { days: ['2026/12/21'], closes: {} })), null);
});

test('最近幾天連開高低也存：最多 10 天，沒有成交是 null，同一天再加一次就換新的', () => {
  const { recentDays, recent } = addCloses({ ...SAVED, recentDays: ['2026/12/23'], recent: { 2330: [[101, 103, 100]], 3498: [null] } }, '2026/12/24', day([['2330', 103]]));
  assert.deepEqual([recentDays, recent[2330], recent[3498]], [['2026/12/23', '2026/12/24'], [[101, 103, 100], [102, 104, 101]], undefined]);
  let data = {};
  for (let i = 10; i < 22; i++) data = addRecent(data, `2026/12/${i}`, new Map([['2330', bar(i)]]));
  assert.deepEqual([data.recentDays.length, data.recentDays[0], data.recent[2330][0]], [10, '2026/12/12', [11, 13, 10]]);
  assert.deepEqual(addRecent(data, '2026/12/21', new Map([['2330', bar(99)]])).recent[2330].at(-1), [98, 100, 97]);
});

test('剛上市櫃的記下第一天；上櫃轉上市的以前就有官方收盤價，不算', () => {
  const data = { days: ['2026/12/21', '2026/12/22', '2026/12/23'], closes: { 7801: [null, 71, 65], 8908: [30, 31, 32], 2330: [1, 2, 3] } };
  assert.deepEqual(newListings(data, new Map([['7801', '2026/12/22'], ['8908', '2026/12/22'], ['2330', '1994/09/05'], ['9999', '2026/12/22']])), { 7801: '2026/12/22' });
});

test('只留最近的；整段都沒有成交的不留', () => {
  assert.deepEqual(keepClosesFrom(SAVED, '2026/12/22'), { days: ['2026/12/23'], closes: { 2330: [102] } });
});
