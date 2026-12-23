// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCompare } from './strategy-compare.mjs';

/** 平日的日期 YYYY/MM/DD */
const dates = [];
for (let day = Date.UTC(2023, 0, 2); dates.length < 800; day += 86_400_000) {
  const date = new Date(day);
  if (date.getUTCDay() % 6) dates.push(date.toISOString().slice(0, 10).replaceAll('-', '/'));
}

/** 隨機漲跌的假股票，種子相同走勢就相同 */
function fakeStock(seed) {
  let s = seed * 7919;
  const random = () => (s = (s * 16807) % 2147483647) / 2147483647;
  let price = 100;
  const closes = dates.map(() => (price *= 1 + (random() - 0.49) * 0.05));
  const history = {
    closes,
    opens: closes.map((c, i) => closes[i - 1] ?? c),
    highs: closes.map((c) => c * 1.01),
    lows: closes.map((c) => c * 0.99),
    volumes: dates.map(() => 1_000_000),
    adjusts: dates.map(() => 1),
    volatility: dates.map(() => 1 + random() * 4),
    startIndex: 0,
    dates,
    fullDates: dates,
  };
  return { code: String(1000 + seed), name: `測試${seed}`, history };
}

test('策略對照：下載順序不同，算出來的成績也要相同', () => {
  const stocks = Array.from({ length: 40 }, (_, i) => fakeStock(i + 1));
  const market = { dates, closes: dates.map((_, i) => 100 + i) };
  const compare = buildCompare(stocks, market);
  assert.deepEqual(buildCompare(stocks.toReversed(), market), compare);
  for (const { key, results } of compare.strategies) {
    for (const side of ['LONG', 'SHORT']) assert.ok(results[side].maxDrawdownPercent < 0, `${key} ${side} 沒有回撤`);
  }
});

test('策略對照：最後才多出來的訊號，不影響過去的成績', () => {
  const stocks = Array.from({ length: 40 }, (_, i) => fakeStock(i + 1));
  const market = { dates, closes: dates.map((_, i) => 100 + i) };
  // 股價一直是 100，倒數第二天才突破，所以只在最後一天買進；代號排最前面，會第一個輪到
  const late = fakeStock(999);
  const closes = dates.map((_, i) => (i < dates.length - 2 ? 100 : 105));
  late.code = '0999';
  Object.assign(late.history, { closes, opens: closes, highs: closes, lows: closes });
  const breakout = (list) => buildCompare(list, market).strategies.find((s) => s.key === 'breakout').results.LONG;
  const before = breakout(stocks);
  const after = breakout([late, ...stocks]);
  assert.equal(after.trades, before.trades + 1);
  assert.deepEqual(after.monthly, before.monthly);
  assert.equal(after.maxDrawdownPercent, before.maxDrawdownPercent);
});
