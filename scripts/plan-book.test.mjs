// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PLAN_RULES, PLAN_SIZING } from '../src/app/@service/plan-rules.ts';
import { PRICE_WARNING } from '../src/app/@service/triple-signal.ts';
import { buildPlan } from './plan.mjs';
import { BUY_COST, hasBook, isGone, neededCodes } from './plan-book.mjs';

const DAYS = 330;
const fullDates = [];
for (let day = Date.UTC(2024, 0, 1); fullDates.length < DAYS; day += 86_400_000) {
  const date = new Date(day);
  if (date.getUTCDay() % 6) fullDates.push(date.toISOString().slice(0, 10).replaceAll('-', '/'));
}
/** 每天漲 0.1%，所以一直貼近一年高點；fallAt 那天跌到 rate 倍，之後每天漲 1%（紅K） */
const closesOf = (fallAt = DAYS, rate = 1) =>
  Array.from({ length: DAYS }, (_, i) => (i < fallAt ? 100 * 1.001 ** i : 100 * 1.001 ** (fallAt - 1) * rate * 1.01 ** (i - fallAt)));
const history = (closes, volatility = 3) => ({
  closes,
  opens: closes.map((c, i) => (closes[i - 1] ?? c) * 1.001),
  highs: closes.map((c, i) => Math.max(c, (closes[i - 1] ?? c) * 1.001)),
  lows: closes.map((c, i) => Math.min(c, (closes[i - 1] ?? c) * 1.001)),
  volumes: closes.map(() => 1_000_000),
  adjusts: closes.map(() => 1),
  volatility: closes.map(() => volatility),
  fullDates,
});
const market = history(closesOf());
/** 15 檔，代號越小越優先；其中 105 在第 300 天大跌，會被賣掉、換成下一檔 */
const stocks = Array.from({ length: 15 }, (_, i) => ({
  code: String(101 + i),
  name: `測試${101 + i}`,
  history: history(closesOf(i === 4 ? 300 : DAYS, 0.8), 2 + i),
}));

/** 只看得到第 count 天以前的資料 */
const cut = (h, count) => Object.fromEntries(Object.entries(h).map(([key, list]) => [key, list.slice(0, count)]));
const planOn = (count, previous, list = stocks) =>
  JSON.parse(JSON.stringify(buildPlan(list.map((s) => ({ ...s, history: cut(s.history, count) })), cut(market, count), undefined, null, null, previous)));
/** 從第 from 天起，每天接著前一天公布的算到第 to 天 */
const follow = (from, to, list = stocks) => {
  let plan = planOn(from);
  for (let count = from + 1; count <= to; count++) plan = planOn(count, plan, list);
  return plan;
};
const withoutBook = ({ book, ...plan }) => plan;
const codes = (list) => list.map((s) => s.code);

test('資料沒有變動時：接著帳本算和從頭模擬完全一樣，買賣都有發生', () => {
  const plan = follow(296, 312);
  assert.deepEqual(withoutBook(plan), withoutBook(planOn(312)));
  assert.deepEqual(plan.closed.map((t) => [t.code, t.exitReason]), [['105', 'STOP']]);
  assert.deepEqual([codes(plan.holdings).includes('105'), codes(plan.holdings).includes('113'), plan.book.changed], [false, true, []]);
});

test('帳本那天不在股價的交易日裡：丟出錯誤沿用線上的，不能默默從頭模擬', () => {
  const first = planOn(300);
  assert.throws(() => planOn(301, { ...first, book: { ...first.book, date: '2024/01/06' } }), /帳本記到 2024\/01\/06，股價卻沒有那一天/);
});

test('漏了幾天才更新：沒公布過的買賣單沒有人照著做，所以不成交；到最後一天再公布，隔天才賣、才買', () => {
  const [on, late] = [follow(299, 303), planOn(303, planOn(299))]; // 105 在第 300 天大跌，每天都有更新的話第 302 天開盤賣
  const sold = (plan) => plan.closed.filter((t) => t.code === '105').map((t) => t.exitDate);
  assert.deepEqual([sold(on), sold(late)], [[fullDates[302]], []]);
  const waiting = late.holdings.find((h) => h.code === '105');
  assert.equal(waiting.exitReason, 'STOP'); // 這份操作單才叫人賣
  assert.equal(late.holdings.some((h) => h.entryDate > fullDates[299]), false); // 那幾天的買單也沒公布過
  const next = planOn(304, late);
  assert.deepEqual([sold(next), next.holdings.filter((h) => h.entryDate > fullDates[299]).map((h) => h.entryDate)], [[fullDates[303]], [fullDates[303]]]);
});

test('太多檔抓不到股價時先不叫人買：隔天帳本也不買，賣單照常；同一天補抓到了就恢復', () => {
  const before = follow(299, 302); // 105 明天賣，會空出一個位子
  assert.equal(before.candidates.some((c) => c.action === 'BUY'), true);
  const paused = JSON.parse(JSON.stringify(buildPlan(stocks.map((s) => ({ ...s, history: cut(s.history, 302) })), cut(market, 302), undefined, null, null, follow(299, 301), { isBuyPaused: true })));
  assert.deepEqual([paused.isBuyPaused, paused.candidates.some((c) => c.action === 'BUY')], [true, false]);
  const after = planOn(303, paused);
  assert.deepEqual([codes(after.holdings).includes('105'), after.holdings.some((h) => h.entryDate === fullDates[302])], [false, false]);
  assert.deepEqual(planOn(302, paused).candidates, before.candidates);
});

test('規則定案後的成績：接著帳本算也是從定案那天的總資金開始比，和從頭模擬一樣', () => {
  const original = PLAN_RULES.decidedOn;
  try {
    PLAN_RULES.decidedOn = fullDates[300]; // 帳本走到第 306 天時，定案日已經過了
    const plan = follow(299, 307);
    assert.deepEqual(plan.live, planOn(307).live);
    assert.deepEqual([plan.live.days, plan.live.percent !== 0], [6, true]);
  } finally {
    PLAN_RULES.decidedOn = original;
  }
});

test('帳本記得從哪天開始：接著算不會變，從頭模擬就是當天', () => {
  const first = planOn(300);
  assert.deepEqual([first.book.since, planOn(301, first).book.since, planOn(301).book.since], [fullDates[299], fullDates[299], fullDates[300]]);
  const { since, ...old } = first.book; // 以前的帳本沒有這個欄位
  assert.equal(planOn(301, { ...first, book: old }).book.since, null);
});

test('一定要有股價的：手上的、昨晚公布要買的；停止交易買不到的、同一天重算的不用等', () => {
  const previous = { dataDate: '2026/12/30', book: { positions: [{ code: '6214' }] }, candidates: [{ code: '2397', action: 'BUY' }, { code: '5269', action: 'WAIT' }, { code: '8101', action: 'BUY' }], rebound: { candidates: [{ code: '2393', action: 'BUY' }] } };
  const needed = (dataDate) => [...neededCodes(previous, dataDate, (code) => code !== '8101')];
  assert.deepEqual(needed('2026/12/31'), ['6214', '2397', '2393']);
  assert.deepEqual(needed('2026/12/30'), ['6214']);
});

test('同一天重算一次：持股不變，明天要做的事用最新的資料', () => {
  const first = planOn(300);
  const again = planOn(300, first);
  assert.deepEqual(again, first);
});

test('每月報酬：算過的月份不會被改寫，只往下接；上次公布的沒有每月淨值就從頭補', () => {
  const before = follow(296, 312);
  const fixed = stocks.map((s) => (s.code === '101' ? { ...s, history: history(closesOf(280, 0.8), 2) } : s)); // 更早以前的股價被修正過
  const after = planOn(313, before, fixed);
  assert.deepEqual(after.months.slice(0, -1), before.months.slice(0, -1));
  assert.notDeepEqual(planOn(313, null, fixed).months.slice(0, -1), before.months.slice(0, -1));
  const { months, ...old } = before;
  assert.deepEqual(planOn(313, old).months, planOn(313, before).months);
  // 最後一個月算到最新一天；0050 從模擬開始的前一天算起（每天漲 0.1%）
  assert.equal(months.at(-1).month, fullDates[311].slice(0, 7));
  assert.equal(months.at(-1).market, Number((1.001 ** (311 - fullDates.indexOf(before.startDate) + 1)).toFixed(5)));
});

test('以前買過、已經賣掉的股票下市：持股和歷史紀錄都不變', () => {
  const before = follow(296, 312);
  const left = stocks.filter((s) => s.code !== '105');
  const after = planOn(313, before, left);
  assert.deepEqual([codes(after.holdings), after.closed], [codes(before.holdings), before.closed]);
  assert.deepEqual(after.holdings.map((h) => h.entryDate), before.holdings.map((h) => h.entryDate));
  // 從頭重算的話，一開始就會買到別檔，113 的買進日期也會不同
  assert.notDeepEqual(planOn(313, null, left).closed, before.closed);
});

test('舊股價被修正：昨天公布的持股還在，不會變成早就賣掉', () => {
  const before = planOn(320);
  const fixed = stocks.map((s) => (s.code === '101' ? { ...s, history: history(closesOf(310, 0.8), 2) } : s)); // 第 310 天其實大跌過
  const after = planOn(321, before, fixed);
  assert.ok(codes(after.holdings).includes('101'));
  assert.deepEqual(after.closed, before.closed);
  // 標出是哪一檔、出場價從多少變多少；從頭模擬的話，這檔早就不見了
  const [published] = before.holdings;
  assert.deepEqual(after.book.changed.map((c) => [c.code, c.date, c.before]), [['101', fullDates[319], published.stopPrice]]);
  assert.notEqual(after.book.changed[0].after, published.stopPrice);
  assert.equal(codes(planOn(321, null, fixed).holdings).includes('101'), false);
  assert.deepEqual(planOn(321, after, fixed).book.changed, after.book.changed); // 同一天再部署一次，提醒還在
});

test('出場價差 0.2% 以內是四捨五入，不算被修正；公布要賣、重算卻不用賣的算', () => {
  const before = planOn(320);
  const published = (patch) => ({ ...before, holdings: before.holdings.map((h, i) => (i ? h : { ...h, ...patch(h) })) });
  const changed = (plan) => planOn(321, plan).book.changed.map((c) => c.code);
  assert.deepEqual(changed(published((h) => ({ stopPrice: h.stopPrice * 1.001 }))), []);
  assert.deepEqual(changed(published((h) => ({ stopPrice: h.stopPrice * 1.01 }))), ['101']);
  const leaving = published(() => ({ exitReason: 'STOP' }));
  assert.deepEqual(changed(leaving), ['101']);
  assert.ok(!codes(planOn(321, leaving).holdings).includes('101')); // 公布過要賣，就照公布的賣
});

test('同一天重算：舊資料被修正過也不標，要不要賣用最新的資料決定', () => {
  const before = planOn(320);
  const fixed = stocks.map((s) => (s.code === '101' ? { ...s, history: history(closesOf(310, 0.8), 2) } : s));
  const again = planOn(320, before, fixed);
  assert.deepEqual(again.book.changed, []);
  assert.notEqual(again.holdings.find((h) => h.code === '101').stopPrice, before.holdings[0].stopPrice);
});

test('大盤剛跌到季線下，同一天重算也不叫人買', () => {
  const weak = history(closesOf(319, 0.8)); // 最後一天大跌
  const on = (previous) => JSON.parse(JSON.stringify(buildPlan(stocks.map((s) => ({ ...s, history: cut(s.history, 320) })), cut(weak, 320), undefined, null, null, previous)));
  const original = PLAN_RULES.simulateFrom;
  try {
    PLAN_RULES.simulateFrom = fullDates[319]; // 從最後一天開始，手上是空的，有位子也有錢
    const first = on();
    assert.deepEqual([first.market.isUp, first.candidates.length > 0, first.candidates.filter((c) => c.action === 'BUY')], [false, true, []]);
    assert.deepEqual(on(first), first);
  } finally {
    PLAN_RULES.simulateFrom = original;
  }
});

test('帳本那天剛好除息：昨天公布的出場價換算後一樣，不算被修正', () => {
  const day = 318; // 這天除息 3%，前面的還原係數變小
  const paid = stocks.map((s) => (s.code === '101' ? { ...s, history: { ...s.history, adjusts: s.history.adjusts.map((_, i) => (i < day ? 0.97 : 1)) } } : s));
  const before = planOn(day + 1, null, paid);
  assert.ok(codes(before.holdings).includes('101'));
  assert.deepEqual(planOn(day + 2, before, paid).book.changed, []);
});

test('停止交易的股票，帳本記的是最後一次有股價的日子，不是今天', () => {
  const halted = stocks.map((s) => (s.code === '101' ? { ...s, history: cut(s.history, 317) } : s));
  const plan = JSON.parse(JSON.stringify(buildPlan(halted.map((s) => ({ ...s, history: cut(s.history, 320) })), cut(market, 320))));
  assert.deepEqual(['101', '102'].map((code) => plan.book.positions.find((p) => p.code === code).seen), [fullDates[316], fullDates[319]]);
});

test('持股今天配股：昨天公布的出場價是配股前的水準，換算後一樣，不算被修正', () => {
  const before = planOn(320);
  const { volumes, ...rest } = stocks[0].history;
  const toNew = (list, key) => (['opens', 'highs', 'lows', 'closes'].includes(key) ? list.map((price) => price / 1.1) : list); // 配股 10%，以前的股價跟著變少
  const issued = {
    ...Object.fromEntries(Object.entries(rest).map(([key, list]) => [key, toNew(list, key)])),
    volumes: volumes.map((v, i) => (i < 320 ? v * 1.1 : v)),
    rawVolumes: volumes,
  };
  const after = planOn(321, before, stocks.map((s) => (s.code === '101' ? { ...s, history: issued } : s)));
  const stopOf = (plan) => plan.holdings.find((h) => h.code === '101').stopPrice;
  assert.deepEqual(after.book.changed, []);
  assert.ok(Math.abs(stopOf(after) / (stopOf(before) / 1.1) - 1) < 0.002);
});

test('手上的股票下市：用最後的價格結清，錢拿回來', () => {
  const before = planOn(320);
  const gone = before.holdings[0];
  const after = planOn(321, before, stocks.filter((s) => s.code !== gone.code));
  const [sold, ...others] = after.closed;
  assert.deepEqual([sold.code, sold.exitReason, sold.exitPrice, sold.returnPercent], [gone.code, 'DELISTED', gone.lastPrice, gone.returnPercent]);
  assert.deepEqual(others, before.closed);
  const { amount } = before.book.positions.find((p) => p.code === gone.code);
  assert.ok(Math.abs(after.book.cash - (before.book.cash + amount * BUY_COST * (1 + gone.returnPercent / 100))) < 1e-9); // 報酬是和買進的全部成本比，手續費也要算
  assert.equal(after.holdings.length, before.holdings.length - 1);
});

test('只是一時抓不到，不能當成下市', () => {
  assert.equal(isGone({ seen: fullDates.at(-2) }, fullDates), false);
  assert.equal(isGone({ seen: fullDates.at(-6) }, fullDates), false); // 剛好 5 個交易日還要等
  assert.equal(isGone({ seen: fullDates.at(-7) }, fullDates), true);
});

test('規則改過：帳本不能接著用，從頭模擬', () => {
  const plan = planOn(300);
  assert.equal(hasBook(plan), true);
  const original = PLAN_RULES.slots;
  try {
    PLAN_RULES.slots = 6;
    assert.equal(hasBook(plan), false);
    assert.equal(planOn(301, plan).holdings.length, 6);
  } finally {
    PLAN_RULES.slots = original;
  }
  assert.deepEqual([hasBook(null), hasBook({ holdings: [] })], [false, false]); // 以前的檔案沒有帳本
  for (const [rules, key] of [[PLAN_SIZING, 'max'], [PRICE_WARNING, 'farPercent']]) { // 部位大小、警訊的數字也算規則
    const value = rules[key];
    try {
      rules[key] = value * 2;
      assert.equal(hasBook(plan), false, key);
    } finally {
      rules[key] = value;
    }
  }
});
