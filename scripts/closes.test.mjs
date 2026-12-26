// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCloses, CLOSES_FILES, joinCloses, keepClosesFrom, splitCloses } from './closes.mjs';

/** 一天的收盤價：1000～2599 都是 50 元，再加上 more */
const day = (more = []) => new Map([...Array.from({ length: 1600 }, (_, i) => [String(1000 + i), 50]), ...more]);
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
  assert.throws(() => addCloses(SAVED, '2026/12/24', new Map([['2330', 103]])), /只有 1 檔/);
});

test('分成 10 份再合起來要一樣；少一份或日期不同就不用', () => {
  const files = splitCloses(SAVED);
  assert.deepEqual(files.map((f) => Object.keys(f.closes)).flat(), ['2330', '3498']);
  assert.deepEqual(Object.keys(files[CLOSES_FILES.indexOf('closes-8.json')].closes), ['3498']);
  assert.deepEqual(joinCloses(files), SAVED);
  assert.equal(joinCloses(files.with(3, null)), null);
  assert.equal(joinCloses(files.with(3, { days: ['2026/12/21'], closes: {} })), null);
});

test('只留最近的；整段都沒有成交的不留', () => {
  assert.deepEqual(keepClosesFrom(SAVED, '2026/12/22'), { days: ['2026/12/23'], closes: { 2330: [102] } });
});
