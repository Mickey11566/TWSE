// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPlan } from './plan.mjs';

/** 平日的日期 YYYY/MM/DD */
const DAYS = 330;
const fullDates = [];
for (let day = Date.UTC(2024, 0, 1); fullDates.length < DAYS; day += 86_400_000) {
  const date = new Date(day);
  if (date.getUTCDay() % 6) fullDates.push(date.toISOString().slice(0, 10).replaceAll('-', '/'));
}
const history = (closes, { volume = 1_000_000, volatility = 3 } = {}) => ({
  closes,
  opens: closes.map((c, i) => (closes[i - 1] ?? c) * 1.001), // 開盤和前一天收盤差一點，才看得出用哪個價格成交
  volumes: closes.map(() => volume),
  adjusts: closes.map(() => 1),
  volatility: closes.map(() => volatility),
  startIndex: 0,
  fullDates,
});
/** 每天漲 0.1%，所以一直貼近一年高點 */
const rising = Array.from({ length: DAYS }, (_, i) => 100 * 1.001 ** i);
const stock = (code, options, closes = rising) => ({ code: String(code), name: `測試${code}`, history: history(closes, options) });
const upMarket = history(rising);
const codes = (list) => list.map((s) => s.code);

test('大盤在季線下：一檔都不買，候選股只給參考', () => {
  const plan = buildPlan([stock(1)], history([...rising].reverse()));
  assert.equal(plan.market.isUp, false);
  assert.deepEqual([plan.holdings, plan.closed, plan.cashPercent], [[], [], 100]);
  assert.equal(plan.candidates[0].action, 'WAIT');
});

test('最多 12 檔，波動小、成交額小的優先；波動小的買多一點', () => {
  const stocks = Array.from({ length: 15 }, (_, i) => stock(101 + i, { volatility: 2 + i, volume: 1_000_000 + i * 1000 }));
  const plan = buildPlan(stocks.toReversed(), upMarket);
  assert.deepEqual(codes(plan.holdings), codes(stocks.slice(0, 12)));
  assert.deepEqual(plan.candidates.map((c) => c.action), [...new Array(12).fill('HOLDING'), 'WAIT', 'WAIT', 'WAIT']);
  assert.deepEqual([plan.candidates[0].weightPercent, plan.candidates[12].weightPercent], [12.5, 3.3]);
});

test('太冷門、離一年高點太遠、成交量太少的不買', () => {
  const far = rising.map((c, i) => (i > 300 ? rising[300] * 0.94 : c));
  const plan = buildPlan([stock(1, {}, rising.map((c) => c / 10)), stock(2, {}, far), stock(3, { volume: 400_000 }), stock(4)], upMarket);
  assert.deepEqual(codes(plan.candidates), ['4']);
});

test('電信三雄起伏太小，不買也不列入排名', () => {
  const plan = buildPlan([stock(2412), stock(3045), stock(4904), stock(4)], upMarket);
  assert.deepEqual([codes(plan.holdings), codes(plan.candidates)], [['4'], ['4']]);
});

test('收盤跌破才賣，隔天開盤成交；分得出停損和移動停利', () => {
  const fall = (from, rate) => rising.map((c, i) => (i >= from ? rising[from - 1] * rate : c));
  const loss = buildPlan([stock(1, {}, fall(245, 0.88))], upMarket).closed[0];
  assert.deepEqual([loss.exitReason, loss.entryDate, loss.exitDate], ['STOP', fullDates[241], fullDates[246]]);
  assert.equal(loss.exitPrice, Number((rising[244] * 0.88 * 1.001).toFixed(2)));
  const gain = buildPlan([stock(1, {}, fall(320, 0.84))], upMarket).closed[0];
  assert.deepEqual([gain.exitReason, gain.exitDate], ['TRAILING', fullDates[321]]);
});

test('執行計畫：最高價、出場價，以及在出場價賣掉是停利還是停損', () => {
  const entry = rising[240] * 1.001;
  const two = (value) => Number(value.toFixed(2));
  const net = (price) => two(((price * 0.993575) / (entry * 1.003425) - 1) * 100); // 扣掉手續費、稅、滑價
  const plan = (closes) => buildPlan([stock(1, {}, closes)], upMarket).holdings[0];
  // 只漲 2% 就停住：最高價回落 15% 還比停損價低，所以用停損價，賣掉是賠的
  const small = plan(rising.map((c, i) => (i > 260 ? rising[260] : c)));
  assert.deepEqual([small.highPrice, small.stopPrice, small.stopReturnPercent], [two(rising[260]), two(entry * 0.9), net(entry * 0.9)]);
  // 大漲之後：改用最高價回落 15%，賣掉是賺的
  const high = rising.at(-1) * 1.5;
  const big = plan(rising.map((c, i) => (i > 300 ? c * 1.5 : c)));
  assert.deepEqual([big.highPrice, big.stopPrice, big.stopReturnPercent], [two(high), two(high * 0.85), net(high * 0.85)]);
  assert.deepEqual([small.stopBasis, big.stopBasis], ['STOP', 'TRAILING']);
  assert.ok(small.stopReturnPercent < 0 && big.stopReturnPercent > 0);
});

test('今天跌破的標示明天賣，空出來的位子由下一順位補上', () => {
  const stocks = Array.from({ length: 13 }, (_, i) => stock(101 + i, { volatility: 2 + i, volume: 1_000_000 + i * 1000 }));
  stocks[0] = stock(101, { volatility: 2 }, rising.map((c, i) => (i === DAYS - 1 ? c * 0.8 : c)));
  const plan = buildPlan(stocks, upMarket);
  assert.deepEqual(codes(plan.holdings.filter((h) => h.exitReason)), ['101']);
  assert.deepEqual(codes(plan.candidates.filter((c) => c.action === 'BUY')), ['113']);
});
