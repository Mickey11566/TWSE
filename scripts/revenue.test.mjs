// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dailyRevenueGrowth, latestMonth, newerRevenue, parseCsv, shiftMonth, updateRevenue, mergeBase } from './revenue.mjs';

const HEADER = '\uFEFF出表日期,資料年月,公司代號,公司名稱,產業別,營業收入-當月營收,營業收入-上月營收,備註';
/** 觀測站的 CSV：1000 這家的營收可以指定，其他湊滿家數 */
const csv = (month, value, count = 600) =>
  [HEADER, ...Array.from({ length: count }, (_, i) => `"115/12/11","${month}","${1000 + i}","公司${i}","半導體業","${i ? 5 : value}","4","新產品,客戶需求增加"`)].join('\r\n');
const range = (from, count) => Array.from({ length: count }, (_, i) => shiftMonth(from, i));

test('月份加減會跨年；11 日起才知道上個月的營收', () => {
  assert.deepEqual([shiftMonth('2026/01', -1), shiftMonth('2026/11', 3), shiftMonth('2026/03', -12)], ['2025/12', '2027/02', '2025/03']);
  assert.deepEqual(['2026/12/10', '2026/12/11', '2026/01/10', '2026/01/31'].map(latestMonth), ['2026/10', '2026/11', '2025/11', '2025/12']);
});

test('讀觀測站的 CSV：備註有逗號也不影響；月份不對、家數太少就不採用', () => {
  const values = parseCsv(csv('115/11', 1234), '2026/11');
  assert.deepEqual([values.get('1000').now, values.get('1001').now, values.size], [1234, 5, 600]);
  assert.throws(() => parseCsv(csv('115/10', 1234), '2026/11'), /不是 2026\/11/);
  assert.throws(() => parseCsv(csv('115/11', 1234, 20), '2026/11'), /不完整/);
});

test('1～9 月：觀測站寫 115/8，開放資料寫 11508，都讀得懂', () => {
  assert.equal(parseCsv(csv('115/8', 7), '2026/08').get('1000').now, 7);
  assert.equal(parseCsv(csv('116/1', 8), '2027/01').get('1000').now, 8);
  assert.equal(parseCsv(csv('11601', 9), '2027/01').get('1000').now, 9);
  assert.throws(() => parseCsv(csv('115/8', 7), '2026/10'), /不是 2026\/10/);
});

test('補上缺的月份，並更新最新一個月；新上市的股票前面補 null', async () => {
  const urls = [];
  const getText = async (url) => {
    urls.push(/_(\d+_\d+)\.csv/.exec(url)[1]);
    return csv(`115/${/_(\d+)\.csv/.exec(url)[1]}`, 1000 + Number(/_(\d+)\.csv/.exec(url)[1]));
  };
  const store = { months: ['2026/08', '2026/09'], revenue: { 1000: [1, 2] } };
  const run = (today) => updateRevenue(store, { codes: ['1000', '9999', '1001'], today, getText, getJson: null });
  const result = await run('2026/12/11');
  assert.deepEqual([result.months, urls], [['2026/08', '2026/09', '2026/10', '2026/11'], ['115_10', '115_11']]);
  assert.deepEqual([result.revenue[1000], result.revenue[1001], result.revenue[9999]], [[1, 2, 1010, 1011], [null, null, 5, 5], [null, null, null, null]]);
  assert.deepEqual([store.months.length, store.since], [2, undefined]); // 不改到原本的資料
  assert.deepEqual(result.since, { '2026/10': '2026/12/11' }); // 10 月的早該在 11/11 知道；11 月的準時拿到，不用記
  // 已經是最新的：還是重抓那個月，公司可能更正
  assert.deepEqual((await run('2026/11/10')).revenue[1000], [1, 1009]);
});

test('觀測站抓不到就改用開放資料；都抓不到就先用舊的', async () => {
  const store = { months: ['2026/10'], revenue: { 1000: [7] } };
  const rows = Array.from({ length: 600 }, (_, i) => ({ 資料年月: '11511', 公司代號: String(1000 + i), '營業收入-當月營收': '9' }));
  const fail = async () => {
    throw new Error('連不上');
  };
  const run = (getJson) => updateRevenue(store, { codes: [], today: '2026/12/20', getText: fail, getJson });
  assert.deepEqual(await run(async () => rows), { months: ['2026/10', '2026/11'], revenue: { 1000: [7, 9] }, since: { '2026/11': '2026/12/20' }, base: {} });
  assert.deepEqual(await run(fail), { ...store, since: {}, base: {} });
  assert.deepEqual(await run(async () => rows.map((r) => ({ ...r, 資料年月: '11510' }))), { ...store, since: {}, base: {} }); // 開放資料還沒更新
});

test('上市和上櫃讀不同的檔案，備援也不同', async () => {
  const urls = [];
  const record = (result) => async (url) => {
    urls.push(url);
    if (!result) throw new Error('連不上');
    return result;
  };
  const rows = Array.from({ length: 600 }, (_, i) => ({ 資料年月: '11511', 公司代號: String(1000 + i), '營業收入-當月營收': '9' }));
  const run = (market) => updateRevenue({ months: ['2026/10'], revenue: { 1000: [7] } }, { codes: [], today: '2026/12/20', getText: record(null), getJson: record(rows), market });
  assert.deepEqual([(await run()).revenue[1000], (await run('TPEX')).revenue[1000]], [[7, 9], [7, 9]]);
  assert.deepEqual(urls.map((url) => /sii|otc|t187ap05_\w/.exec(url)[0]), ['sii', 't187ap05_L', 'otc', 't187ap05_O']);
});

test('近 3 個月營收和去年同期比；11 日才換成新的月份，資料不夠是 null', () => {
  const months = range('2025/07', 17); // 到 2026/11
  // 去年 9～11 月合計 300，今年 9～11 月合計 270；8～10 月合計 330 對 300
  const now = { '2026/08': 130, '2026/09': 100, '2026/10': 100, '2026/11': 70 };
  const store = { months, revenue: { 1000: months.map((m) => now[m] ?? 100), 2000: months.map((_, i) => (i > 10 ? 100 : null)) } };
  const growth = (code, ...dates) => dailyRevenueGrowth(store, code, dates).map((v) => v && Number(v.toFixed(1)));
  assert.deepEqual(growth('1000', '2026/12/10', '2026/12/11'), [10, -10]);
  assert.deepEqual(growth('1000', '2027/01/20'), [-10]); // 新的月份還沒抓到，先用手上最新的
  assert.deepEqual([growth('2000', '2026/12/11'), growth('9999', '2026/12/11')], [[null], [null]]);
  assert.deepEqual(dailyRevenueGrowth(null, '1000', ['2026/12/11']), [null]);
  // 11 月的營收晚到 12/15 才拿到：之前那幾天照舊的算，事後不會變
  const late = { ...store, since: { '2026/11': '2026/12/15' } };
  assert.deepEqual(dailyRevenueGrowth(late, '1000', ['2026/12/11', '2026/12/14', '2026/12/15']).map(Math.round), [10, 10, -10]);
});

test('公司重編過去年的營收：記下公司這次寫的去年同月，年增率用它算；後來又改回來就拿掉', async () => {
  const months = range('2025/09', 15); // 到 2026/11
  const store = { months, revenue: { 1000: months.map(() => 100), 1001: months.map(() => 100) } };
  const rows = (before) => Array.from({ length: 600 }, (_, i) => ({ 資料年月: '11511', 公司代號: String(1000 + i), '營業收入-當月營收': '100', '營業收入-去年當月營收': i ? '100.4' : before }));
  const run = (from, before) => updateRevenue(from, { codes: [], today: '2026/12/20', getText: async () => Promise.reject(new Error('連不上')), getJson: async () => rows(before) });
  const restated = await run(store, '200');
  assert.deepEqual(restated.base, { 1000: { '2026/11': 200 } }); // 差 0.4% 的是四捨五入，不算重編
  const growth = (s, code) => dailyRevenueGrowth(s, code, ['2026/12/20']).map(Math.round);
  assert.deepEqual([growth(restated, '1000'), growth(restated, '1001')], [[-25], [0]]);
  assert.deepEqual((await run(restated, '100')).base, { 1000: {} });
  assert.deepEqual(mergeBase({ base: { 1: { a: 1, b: 2 } } }, { base: { 1: { b: 3 }, 2: { c: 4 } } }), { 1: { a: 1, b: 3 }, 2: { c: 4 } });
  assert.deepEqual(mergeBase({}, null), {});
});

test('歷史檔挑比較新的，格式不對的不用', () => {
  const [a, b] = [{ months: ['2026/10'], revenue: {} }, { months: ['2026/11'], revenue: {} }];
  assert.deepEqual([newerRevenue(a, b), newerRevenue(null, a), newerRevenue('<html>', { months: [] })], [b, a, null]);
});
