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
