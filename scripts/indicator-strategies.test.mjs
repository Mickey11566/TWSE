// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calcKD, calcRSI, findStrategySignals, STRATEGY_KEYS } from './indicator-strategies.mjs';

const history = (closes, volume = 1_000_000) => ({
  closes,
  opens: closes,
  highs: closes.map((c) => c + 1),
  lows: closes.map((c) => c - 1),
  volumes: closes.map(() => volume),
  adjusts: closes.map(() => 1),
  startIndex: 0,
  dates: [],
  fullDates: [],
});
const flat = (n, v = 100) => new Array(n).fill(v);

test('RSI：一路漲是 100，一路跌是 0，前 14 筆沒有值', () => {
  const up = Array.from({ length: 30 }, (_, i) => 100 + i);
  assert.equal(calcRSI(up).at(-1), 100);
  assert.equal(calcRSI(up.toReversed()).at(-1), 0);
  assert.ok(Number.isNaN(calcRSI(up)[13]));
});

test('KD：盤整在 50，連漲後 K > D 且接近 100', () => {
  const { k, d } = calcKD(history([...flat(20), ...Array.from({ length: 20 }, (_, i) => 101 + i * 3)]));
  assert.equal(Math.round(k[19]), 50);
  assert.ok(k.at(-1) > d.at(-1) && k.at(-1) > 80);
});

test('突破 20 日高是作多，跌破 20 日低是作空', () => {
  assert.deepEqual(findStrategySignals('breakout', history([...flat(40), 105]), 'LONG'), [40]);
  assert.deepEqual(findStrategySignals('breakout', history([...flat(40), 95]), 'SHORT'), [40]);
  assert.deepEqual(findStrategySignals('breakout', history([...flat(40), 95]), 'LONG'), []);
});

test('均線：先跌後漲只會出現一次黃金交叉', () => {
  const closes = [...Array.from({ length: 80 }, (_, i) => 200 - i), ...Array.from({ length: 60 }, (_, i) => 121 + i * 2)];
  assert.equal(findStrategySignals('ma-cross', history(closes), 'LONG').length, 1);
  assert.equal(findStrategySignals('ma-cross', history(closes), 'SHORT').length, 0);
});

test('所有策略：成交量不足就沒有訊號，而且只用當天以前的資料', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let price = 100;
  const closes = Array.from({ length: 400 }, () => (price *= 1 + (random() - 0.5) * 0.06));
  for (const key of STRATEGY_KEYS) {
    for (const side of ['LONG', 'SHORT']) {
      const all = findStrategySignals(key, history(closes), side);
      assert.ok(all.length > 0, `${key} ${side} 沒有訊號`);
      assert.deepEqual(findStrategySignals(key, history(closes, 1000), side), []);
      // 把後面的資料切掉，前面的訊號不能變
      assert.deepEqual(findStrategySignals(key, history(closes.slice(0, 250)), side), all.filter((i) => i < 250));
    }
  }
});
