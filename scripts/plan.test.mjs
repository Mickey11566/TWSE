// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { belowAverageDays, closeDay, isAtOrBelow, isLosing, startHolding } from '../src/app/@service/holding-rule.ts';
import { PLAN_RULES } from '../src/app/@service/plan-rules.ts';
import { buildPlan } from './plan.mjs';
import { shiftMonth } from './revenue.mjs';

/** 平日的日期 YYYY/MM/DD */
const DAYS = 330;
const fullDates = [];
for (let day = Date.UTC(2024, 0, 1); fullDates.length < DAYS; day += 86_400_000) {
  const date = new Date(day);
  if (date.getUTCDay() % 6) fullDates.push(date.toISOString().slice(0, 10).replaceAll('-', '/'));
}
const history = (closes, { volume = 1_000_000, volatility = 3 } = {}) => ({
  closes,
  opens: closes.map((c, i) => (closes[i - 1] ?? c) * 1.001), // 開盤和前一天收盤差一點，才看得出用哪個價格成交；股價不動時是黑K
  highs: closes.map((c, i) => Math.max(c, (closes[i - 1] ?? c) * 1.001)),
  lows: closes.map((c, i) => Math.min(c, (closes[i - 1] ?? c) * 1.001)),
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
/** 每週五一筆籌碼；margin 是每檔的融資使用率（千分比），可以給函式讓它隨週數改變。法人都沒買賣 */
const chipsWith = (margin) => {
  const weeks = fullDates.filter((d) => new Date(d).getDay() === 5);
  const fill = (make) => Object.fromEntries(Object.entries(margin).map(([code, value]) => [code, weeks.map((_, i) => make(value, i))]));
  return { weeks, flow: fill(() => 0), margin: fill((value, i) => (typeof value === 'function' ? value(i) : value)) };
};
const codes = (list) => list.map((s) => s.code);
/** 暫時改規則的某個數字，跑完改回來 */
const withRule = (key, value, run) => {
  const original = PLAN_RULES[key];
  try {
    PLAN_RULES[key] = value;
    return run();
  } finally {
    PLAN_RULES[key] = original;
  }
};

test('大盤在季線下：一檔都不買，候選股只給參考', () => {
  const plan = buildPlan([stock(1)], history([...rising].reverse()));
  assert.equal(plan.market.isUp, false);
  assert.deepEqual([plan.holdings, plan.closed, plan.cashPercent], [[], [], 100]);
  assert.equal(plan.candidates[0].action, 'WAIT');
});

test('停止交易的日子買不到也賣不掉：該賣的等恢復交易那天開盤才賣', () => {
  const closes = rising.map((c, i) => (i < 300 ? c : rising[299] * 0.8 * 0.999 ** (i - 300))); // 第 300 天大跌，之後每天再跌一點，不會收紅
  const halted = stock(1, {}, closes);
  for (let i = 306; i < 314; i++) halted.history.volumes[i] = 0;
  const normal = stock(1, {}, closes);
  const [sold, late] = [normal, halted].map((s) => buildPlan([s], upMarket).closed.at(-1));
  assert.equal(fullDates.indexOf(sold.exitDate), 306); // 跌破後等 5 天沒收紅，隔天賣
  assert.equal(fullDates.indexOf(late.exitDate), 314);
});

test('最多 12 檔，波動小、成交額小的優先；波動小的買多一點', () => {
  const stocks = Array.from({ length: 15 }, (_, i) => stock(101 + i, { volatility: 2 + i, volume: 1_000_000 + i * 1000 }));
  const plan = buildPlan(stocks.toReversed(), upMarket);
  assert.deepEqual(codes(plan.holdings), codes(stocks.slice(0, 12)));
  assert.deepEqual(plan.candidates.map((c) => c.action), [...new Array(12).fill('HOLDING'), 'WAIT', 'WAIT', 'WAIT']);
  assert.deepEqual([plan.candidates[0].weightPercent, plan.candidates[12].weightPercent], [12.5, 3.3]);
});

test('大盤在季線下滿 10 個交易日：還在賠錢的隔天開盤賣，賺錢的續抱', () => {
  /** 大盤從 daysAgo 天前開始跌到季線下 */
  const marketDown = (daysAgo) => history(rising.map((c, i) => (i >= DAYS - daysAgo ? c * 0.9 : c)));
  const losing = stock(1, {}, fall(DAYS - 30, 0.8 / 0.86)); // 比買進價低一點，還沒到停損
  const plan = (daysAgo) => buildPlan([losing, stock(2)], marketDown(daysAgo));
  const reasons = (p) => p.holdings.map((h) => [h.code, h.exitReason]);
  assert.deepEqual([plan(9).market.belowDays, reasons(plan(9))], [9, [['1', null], ['2', null]]]);
  assert.ok(plan(9).holdings[0].returnPercent < 0);
  assert.deepEqual([plan(10).market.belowDays, reasons(plan(10))], [10, [['1', 'MARKET'], ['2', null]]]);
  const sold = plan(11);
  assert.deepEqual([codes(sold.holdings), sold.closed.map((t) => [t.code, t.exitReason, t.exitDate])], [['2'], [['1', 'MARKET', fullDates.at(-1)]]]);
  assert.equal(buildPlan([losing], upMarket).market.belowDays, 0);
});

test('大盤弱的期間：從滿 10 天那天，到站回季線的前一天；還沒結束的到最新一天', () => {
  /** 第 from 天起跌到季線下，連續 days 天後漲回來 */
  const dip = (from, days) => history(rising.map((c, i) => (i >= from && i < from + days ? c * 0.9 : c)));
  const periods = (market) => buildPlan([stock(1)], market).market.weakPeriods;
  assert.deepEqual(periods(dip(200, 12)), [{ from: fullDates[209], to: fullDates[211] }]);
  assert.deepEqual(periods(dip(200, 9)), []);
  assert.deepEqual(periods(dip(DAYS - 15, 15)), [{ from: fullDates[DAYS - 6], to: fullDates.at(-1) }]);
});

test('太冷門、離一年高點太遠、成交量太少的不買', () => {
  const far = rising.map((c, i) => (i > 300 ? rising[300] * 0.94 : c));
  const plan = buildPlan([stock(1, {}, rising.map((c) => c / 10)), stock(2, {}, far), stock(3, { volume: 400_000 }), stock(4)], upMarket);
  assert.deepEqual(codes(plan.candidates), ['4']);
});

test('張數看當時實際成交的，不是配股後換算的；剛好 500 張算有', () => {
  const traded = (code, volume, rawVolume) => ({ ...stock(code), history: { ...stock(code, { volume }).history, rawVolumes: rising.map(() => rawVolume) } });
  const plan = buildPlan([traded(1, 600_000, 400_000), traded(2, 400_000, 600_000), traded(3, 500_000, 500_000), traded(4, 500_000, 499_000)], upMarket);
  assert.deepEqual(codes(plan.candidates).sort(), ['2', '3']);
});

test('大盤剛好等於季線算在季線上，不會因為小數誤差時算時不算', () => {
  const flat = new Array(80).fill(89.1); // 60 天平均和收盤一樣，加起來再除會有小數誤差
  assert.deepEqual([...new Set(belowAverageDays(flat))], [0]);
  assert.deepEqual(belowAverageDays([...flat, 89, 88]).slice(-2), [1, 2]);
});

test('剛好等於買進價不算賠；剛好等於出場價算跌破', () => {
  assert.deepEqual([99.9, 100, 100.1].map((close) => isLosing(close, 100)), [true, false, false]);
  assert.deepEqual([99.9, 100, 100.1].map((close) => isAtOrBelow(close, 100)), [true, true, false]);
});

test('大盤弱要賣的那天，如果本來就等到收紅要停損，原因還是寫停損', () => {
  const day = { chipState: 'NORMAL', hasWarning: false };
  const exitOn = (isMarketExit) => {
    const h = startHolding(100);
    closeDay(h, { ...day, open: 95, close: 89, isMarketExit: false }); // 跌破
    closeDay(h, { ...day, open: 87, close: 88, isMarketExit }); // 收紅
    return h.exitReason;
  };
  assert.deepEqual([exitOn(false), exitOn(true)], ['STOP', 'STOP']);
  const calm = startHolding(100);
  closeDay(calm, { ...day, open: 95, close: 95, isMarketExit: true });
  assert.equal(calm.exitReason, 'MARKET');
});

test('電信三雄起伏太小，不買也不列入排名', () => {
  const plan = buildPlan([stock(2412), stock(3045), stock(4904), stock(4)], upMarket);
  assert.deepEqual([codes(plan.holdings), codes(plan.candidates)], [['4'], ['4']]);
});

/** 從第 from 天起跌到前一天的 rate 倍，之後每天漲 step（0 就是黑K，漲 1% 是紅K） */
const fall = (from, rate, step = 0) => rising.map((c, i) => (i >= from ? rising[from - 1] * rate * (1 + step) ** (i - from) : c));

test('收盤跌破才賣，隔天開盤成交；分得出停損和移動停利', () => {
  // 跌破隔天就收紅，所以再隔天開盤賣
  const loss = buildPlan([stock(1, {}, fall(245, 0.88, 0.01))], upMarket).closed[0];
  assert.deepEqual([loss.exitReason, loss.entryDate, loss.exitDate], ['STOP', fullDates[241], fullDates[247]]);
  assert.equal(loss.exitPrice, Number((rising[244] * 0.88 * 1.01 * 1.001).toFixed(2)));
  const gain = buildPlan([stock(1, {}, fall(320, 0.84, 0.01))], upMarket).closed[0];
  assert.deepEqual([gain.exitReason, gain.exitDate], ['TRAILING', fullDates[322]]);
});

test('跌破後沒有收紅：最多等 5 個交易日，等的時候標示等了幾天', () => {
  const { exitWaitDays } = PLAN_RULES;
  const sold = buildPlan([stock(1, {}, fall(300, 0.8))], upMarket).closed[0];
  assert.equal(sold.exitDate, fullDates[300 + exitWaitDays + 1]);
  const state = (daysAgo) => {
    const [h] = buildPlan([stock(1, {}, fall(DAYS - 1 - daysAgo, 0.8))], upMarket).holdings;
    return [h.waitedDays, h.exitReason];
  };
  assert.deepEqual(state(0), [0, null]); // 今天剛跌破，明天先不賣
  assert.deepEqual(state(2), [2, null]);
  assert.deepEqual(state(exitWaitDays - 1), [exitWaitDays - 1, null]);
  assert.deepEqual(state(exitWaitDays), [null, 'STOP']); // 等滿了，明天開盤賣
});

test('跌破後股價又站回出場價，收紅一樣要賣', () => {
  const closes = rising.map((c, i) => (i === 300 ? c * 0.84 : c));
  const [first] = buildPlan([stock(1, {}, closes)], upMarket).closed;
  assert.equal(first.exitDate, fullDates[302]);
});

test('爆量見頂後 10 個交易日內，停利縮緊 5 個百分點；只有量大不算', () => {
  const two = (value) => Number(value.toFixed(2));
  const flat = rising.map((c, i) => (i > 320 ? rising[320] : c));
  /** 第 day 天成交量放大幾倍，盤中最高、最低是收盤的幾倍；預設衝高 8% 後收在最低附近 */
  const spike = (day, volume, high = 1.08, low = 1) => {
    const s = stock(1, {}, flat);
    s.history.volumes = s.history.volumes.map((v, i) => (i === day ? v * volume : v));
    s.history.highs = s.history.highs.map((h, i) => (i === day ? h * high : h));
    s.history.lows = s.history.lows.map((l, i) => (i === day ? l * low : l));
    const [h] = buildPlan([s], upMarket).holdings;
    return [h.stopPrice, h.warnings.map((w) => `${w.type} ${w.date}`).join(), h.chip.trailingPercent, h.stopBasis];
  };
  const top = rising[320];
  assert.deepEqual(spike(325, 5), [two(top * 0.9), `CLIMAX ${fullDates[325]}`, 10, 'TRAILING']);
  assert.deepEqual(spike(325, 3), [two(top * 0.85), '', 15, 'TRAILING']); // 量不夠大
  assert.deepEqual(spike(325, 5, 1.02, 0.9), [two(top * 0.85), '', 15, 'TRAILING']); // 收在當天的上半部
  // 超過 10 天：幅度恢復，但出場價只升不降
  assert.deepEqual(spike(318, 5), [two(top * 0.9), '', 15, 'KEPT']);
});

test('四種警訊各自都會縮緊 5 個百分點；同時有好幾種也只縮一次', () => {
  const months = Array.from({ length: 26 }, (_, i) => shiftMonth('2025/02', i - 25));
  /** 最近 3 個月的營收是去年同期的幾倍 */
  const revenueOf = (rate) => ({ months, revenue: { 1: months.map((_, i) => (i > 22 ? 1000 * rate : 1000)) } });
  const flat = rising.map((c, i) => (i > 320 ? rising[320] : c));
  /** 第 325 天跌到幾倍、量放大幾倍 */
  const plunge = (rate, volume) => {
    const s = stock(1, {}, flat.map((c, i) => (i >= 325 ? c * rate : c)));
    s.history.volumes = s.history.volumes.map((v, i) => (i === 325 ? v * volume : v));
    return s;
  };
  const view = (s, revenue) => {
    const [h] = buildPlan([s], upMarket, new Map(), null, revenue).holdings;
    return [h.chip.trailingPercent, h.warnings.map((w) => [w.type, w.percent ?? w.date].join(' '))];
  };
  assert.deepEqual(view(stock(1, {}, flat), revenueOf(1)), [15, []]);
  assert.deepEqual(view(stock(1, {}, flat), revenueOf(0.8)), [10, ['REVENUE -20']]);
  assert.deepEqual(view(plunge(0.94, 3)), [10, [`PLUNGE ${fullDates[325]}`]]);
  assert.deepEqual([view(plunge(0.94, 1.5)), view(plunge(0.96, 3))], [[15, []], [15, []]]); // 量不夠大、跌不夠多
  const far = stock(1, {}, rising.map((c, i) => (i >= 325 ? c * 1.9 : c))); // 才漲幾天，季線還沒跟上
  assert.equal(view(far)[1][0].split(' ')[0], 'FAR');
  assert.deepEqual(view(plunge(0.94, 3), revenueOf(0.8)), [10, ['REVENUE -20', `PLUNGE ${fullDates[325]}`]]);
});

test('錢用完就不再叫人買，就算還有空位；錢不夠時寫實際能投入的比例', () => {
  // 每檔都很穩，各要 12.5%，8 檔就用完；第 9 檔開始沒有錢
  const calm = Array.from({ length: 10 }, (_, i) => stock(101 + i, { volatility: 1, volume: 1_000_000 + i * 1000 }));
  const full = buildPlan(calm, upMarket);
  assert.equal(full.holdings.length, 8);
  assert.deepEqual(full.candidates.filter((c) => c.action === 'BUY'), []);
  // 還沒開始買的前一天：前 8 檔各 12.5%，後面的先等
  const firstDay = (stocks) => withRule('simulateFrom', fullDates.at(-1), () => buildPlan(stocks, upMarket));
  const start = firstDay(calm);
  assert.deepEqual(start.candidates.map((c) => c.buyPercent), [...new Array(8).fill(12.5), 0, 0]);
  // 一檔 5%、其他 12.5%：最後一檔只剩 7.5% 可以買
  const partly = firstDay([stock(1, { volatility: 5 }), ...calm.slice(0, 8)]).candidates;
  assert.equal(partly.filter((c) => c.action === 'BUY').reduce((sum, c) => sum + c.buyPercent, 0), 100);
  assert.equal(partly.filter((c) => c.action === 'BUY').at(-1).buyPercent, 7.5);
});

test('正在被處置的股票標示到哪一天，已經結束的不標', () => {
  const last = fullDates.at(-1);
  const plan = buildPlan([stock(1), stock(2), stock(3)], upMarket, new Map([['1', '2099/01/05'], ['2', last]]));
  assert.deepEqual(plan.candidates.map((c) => [c.code, c.restrictedUntil]), [['1', '2099/01/05'], ['2', null], ['3', null]]);
});

test('規則定案後的成績：從定案日的收盤開始算', () => {
  const liveFrom = (date) => withRule('decidedOn', date, () => buildPlan([stock(1)], upMarket).live);
  const live = liveFrom(fullDates.at(-11));
  assert.deepEqual([live.days, live.marketPercent], [10, 1]); // 每天漲 0.1%，10 天約 1%
  assert.ok(live.percent > 0 && live.percent < live.marketPercent); // 只有一部分資金在股票上
  assert.deepEqual(liveFrom('2099/01/01'), { days: 0, percent: 0, marketPercent: 0 });
});

test('模擬起點固定：資料往後移幾天，過去的買賣不會變', () => {
  // 每天晚一天抓資料，最舊的那天就會不見
  const shift = (h, days) => ({ ...h, ...Object.fromEntries(Object.entries(h).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.slice(days)])) });
  const stocks = [stock(1), stock(2, {}, fall(300, 0.8)), stock(3)];
  const run = (days) => withRule('simulateFrom', fullDates[250], () => buildPlan(stocks.map((s) => ({ ...s, history: shift(s.history, days) })), shift(upMarket, days)));
  const [before, after] = [run(0), run(5)];
  assert.equal(before.startDate, fullDates[250]);
  assert.deepEqual([after.startDate, after.closed, codes(after.holdings)], [before.startDate, before.closed, codes(before.holdings)]);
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
  const high = rising.at(-1) * 1.3;
  const big = plan(rising.map((c, i) => (i > 300 ? c * 1.3 : c)));
  assert.deepEqual([big.highPrice, big.stopPrice, big.stopReturnPercent], [two(high), two(high * 0.85), net(high * 0.85)]);
  assert.deepEqual([small.stopBasis, big.stopBasis], ['STOP', 'TRAILING']);
  assert.ok(small.stopReturnPercent < 0 && big.stopReturnPercent > 0);
});

test('回落幾 % 就賣看籌碼：偏弱 10%、普通 15%、偏強 18%', () => {
  const fallTo = (rate) => fall(320, rate);
  const chips = chipsWith({ 1: 250, 2: 100, 3: 20 }); // 融資使用率 25%、10%、2%
  const left = (rate) => {
    const plan = buildPlan([1, 2, 3].map((code) => stock(code, {}, fallTo(rate))), upMarket, new Map(), chips);
    return [codes(plan.holdings).sort(), [...new Set(plan.closed.map((t) => t.exitReason))]];
  };
  assert.deepEqual(left(0.91), [['1', '2', '3'], []]);
  assert.deepEqual(left(0.89), [['2', '3'], ['TRAILING']]);
  assert.deepEqual(left(0.84), [['3'], ['TRAILING']]);
});

test('籌碼從偏弱變回普通：出場價只升不降，標示是之前提高的', () => {
  const flat = rising.map((c, i) => (i > 300 ? rising[300] : c));
  const hold = (margin) => buildPlan([stock(1, {}, flat)], upMarket, new Map(), chipsWith({ 1: margin })).holdings[0];
  const two = (value) => Number(value.toFixed(2));
  const back = hold((week) => (week < 62 ? 250 : 100));
  assert.deepEqual([back.stopPrice, back.stopBasis, back.chip.state], [two(rising[300] * 0.9), 'KEPT', 'NORMAL']);
  const normal = hold(100);
  assert.deepEqual([normal.stopPrice, normal.stopBasis], [two(rising[300] * 0.85), 'TRAILING']);
});

test('籌碼偏強的多買 1.3 倍；候選和持股都附上籌碼數字', () => {
  const plan = buildPlan([stock(1), stock(2)], upMarket, new Map(), chipsWith({ 1: 20, 2: 100 }));
  assert.deepEqual(plan.candidates.map((c) => c.weightPercent), [10.8, 8.3]);
  assert.deepEqual(plan.candidates[0].chip, { state: 'STRONG', flowPercent: 0, marginPercent: 2, trailingPercent: 18 });
  assert.deepEqual(plan.holdings.map((h) => h.chip.state), ['STRONG', 'NORMAL']);
  assert.ok(plan.chipDate < fullDates.at(-1));
  assert.equal(buildPlan([stock(1)], upMarket).chipDate, null);
});

test('等到收紅的標示明天賣，空出來的位子由下一順位補上；還在等的不空出位子', () => {
  const stocks = Array.from({ length: 13 }, (_, i) => stock(101 + i, { volatility: 2 + i, volume: 1_000_000 + i * 1000 }));
  const nextDay = (closes) => {
    stocks[0] = stock(101, { volatility: 2 }, closes);
    const plan = buildPlan(stocks, upMarket);
    return [codes(plan.holdings.filter((h) => h.exitReason)), codes(plan.candidates.filter((c) => c.action === 'BUY'))];
  };
  assert.deepEqual(nextDay(fall(DAYS - 1, 0.8)), [[], []]);
  assert.deepEqual(nextDay(fall(DAYS - 2, 0.8, 0.01)), [['101'], ['113']]);
});

/** 大盤和股票在 daysAgo 天前那天急跌；rates 是每檔跌到前一天的幾倍。股票早就離一年高點很遠，一般規則不會買 */
const crash = (daysAgo, rates, { marketRate = 0.9, change = () => {}, others = [] } = {}) => {
  const at = DAYS - 1 - daysAgo;
  const stocks = rates.map((rate, k) => {
    const s = stock(201 + k, {}, rising.map((_, i) => (i < 100 ? 100 : i < at ? 80 : 80 * rate)));
    change(s.history, at, k);
    return s;
  });
  const market = history(rising.map((c, i) => (i >= at ? c * marketRate : c)));
  return buildPlan([...others, ...stocks], market);
};

test('大盤急跌：買 5 天跌超過 20% 裡跌最深的 3 檔，每檔 5%', () => {
  const { rebound, holdings } = crash(0, [0.79, 0.7, 0.85, 0.78, 0.75]);
  assert.equal(rebound.isActive, true);
  assert.deepEqual(rebound.candidates.map((c) => [c.code, c.changePercent, c.action, c.buyPercent]), [
    ['202', -30, 'BUY', 5],
    ['205', -25, 'BUY', 5],
    ['204', -22, 'BUY', 5],
    ['201', -21, 'WAIT', 0],
  ]);
  assert.deepEqual([rebound.holdings, holdings], [[], []]);
});

/** 反彈單改成抱 3 天來測：第 3 天時，第四名還符合「5 天跌超過 20%」 */
const holdReboundFor3Days = (run) => withRule('rebound', { ...PLAN_RULES.rebound, holdDays: 3 }, run);

test('反彈單抱滿規定的天數，隔天開盤賣；賣掉的當天不買回', () => {
  holdReboundFor3Days(() => {
    const rates = [0.7, 0.72, 0.74, 0.76];
    const first = crash(1, rates).rebound;
    assert.deepEqual(first.holdings.map((h) => [h.code, h.entryDate, h.heldDays, h.isLeaving]), ['201', '202', '203'].map((c) => [c, fullDates.at(-1), 1, false]));
    assert.equal(first.holdings[0].entryPrice, 56.06); // 開盤價，不是收盤價
    const third = crash(3, rates).rebound;
    assert.deepEqual(third.holdings.map((h) => [h.heldDays, h.isLeaving]), new Array(3).fill([3, true]));
    assert.deepEqual(third.candidates.map((c) => c.action), ['HOLDING', 'HOLDING', 'HOLDING', 'BUY']);
    const sold = crash(4, rates);
    assert.deepEqual(sold.closed.map((t) => [t.code, t.exitReason, t.exitDate]), ['201', '202', '203'].map((c) => [c, 'REBOUND', fullDates.at(-1)]));
    assert.deepEqual(codes(sold.rebound.holdings), ['204']);
    assert.deepEqual([sold.rebound.stats.trades, sold.rebound.stats.winRate], [3, 0]); // 股價沒動，賠掉成本
  });
});

test('大盤跌不夠深、個股跌不夠多、量太少：都不買反彈單', () => {
  const calm = crash(0, [0.7], { marketRate: 0.93 }).rebound;
  assert.deepEqual([calm.isActive, calm.candidates], [false, []]);
  assert.deepEqual(codes(crash(0, [0.805, 0.795]).rebound.candidates), ['202']); // 跌 19.5% 不夠，20.5% 才算
  const thin = (h, at) => (h.volumes = h.volumes.map((v, i) => (i === at ? 400_000 : v)));
  assert.deepEqual(crash(0, [0.7], { change: thin }).rebound.candidates, []);
});

test('反彈單：開盤鎖漲停買不到，改買下一檔；開盤鎖跌停賣不掉，順延一天', () => {
  holdReboundFor3Days(() => {
    const rates = [0.7, 0.72, 0.74, 0.76];
    const openAt = (day, rate) => (h, at, k) => k === 0 && (h.opens = h.opens.map((o, i) => (i === at + day ? o * rate : o)));
    assert.deepEqual(codes(crash(1, rates, { change: openAt(1, 1.1) }).rebound.holdings), ['202', '203', '204']);
    const stuck = crash(4, rates, { change: openAt(4, 0.9) });
    assert.deepEqual([codes(stuck.closed), codes(stuck.rebound.holdings)], [['202', '203'], ['201', '204']]);
  });
});

test('錢都在一般持股上：沒有現金就不買反彈單', () => {
  const calm = Array.from({ length: 8 }, (_, i) => stock(101 + i, { volatility: 1 }));
  const { rebound, holdings } = crash(0, [0.7], { others: calm });
  assert.equal(holdings.length, 8);
  assert.deepEqual(rebound.candidates.map((c) => [c.action, c.buyPercent]), [['WAIT', 0]]);
});

test('剩下的錢不到 5% 的一半就不買反彈單，夠一半就買剩下的', () => {
  /** 前一天空手，今天買滿 7 檔各 12.5%，第 8 檔看波動買多少；剩下的現金留給反彈單 */
  const leftFor = (volatility) => {
    const others = Array.from({ length: 8 }, (_, i) => stock(101 + i, { volatility: i === 7 ? volatility : 1, volume: 1_000_000 + i * 1000 }));
    const [first] = withRule('simulateFrom', fullDates.at(-2), () => crash(0, [0.7], { others })).rebound.candidates;
    return [first.action, first.buyPercent];
  };
  assert.deepEqual(leftFor(2.65), ['BUY', 3.1]);
  assert.deepEqual(leftFor(2.38), ['WAIT', 0]); // 只剩 2%
});

test('抱滿的反彈單明天賣掉，拿回的錢可以再買下一檔反彈單', () => {
  holdReboundFor3Days(() => {
    const others = Array.from({ length: 7 }, (_, i) => stock(101 + i, { volatility: i === 6 ? 2.5 : 1, volume: 1_000_000 + i * 1000 })); // 共 85%，剩下的剛好 3 檔反彈單
    const plan = withRule('simulateFrom', fullDates.at(-6), () => crash(3, [0.7, 0.72, 0.74, 0.76], { others }));
    assert.ok(plan.cashPercent < 1);
    assert.deepEqual(plan.rebound.candidates.map((c) => c.action), ['HOLDING', 'HOLDING', 'HOLDING', 'BUY']);
    assert.ok(plan.rebound.candidates[3].buyPercent > 4.5);
  });
});

/** 模擬從倒數第二天開始，所以最後一天是第一次買進；change 可以改第一檔最後一天的股價 */
const firstBuy = (change) =>
  withRule('simulateFrom', fullDates.at(-2), () => {
    const stocks = Array.from({ length: 13 }, (_, i) => stock(101 + i, { volatility: 2 + i, volume: 1_000_000 + i * 1000 }, [...rising]));
    change(stocks[0].history, DAYS - 1);
    return buildPlan(stocks, upMarket);
  });

test('一般買單用收盤價成交，不是開盤價', () => {
  const plan = firstBuy((h, last) => (h.opens[last] = h.closes[last] * 1.05));
  const [first] = plan.holdings;
  assert.deepEqual([first.code, first.entryDate, first.entryPrice], ['101', fullDates.at(-1), Number(rising.at(-1).toFixed(2))]);
  assert.equal(first.returnPercent, -0.98); // 剛買的，只賠手續費、稅和滑價
});

test('收盤鎖漲停買不到，改買下一檔；只有盤中碰到漲停、收盤打開的照買', () => {
  const locked = firstBuy((h, last) => (h.closes[last] = h.highs[last] = h.closes[last - 1] * 1.1));
  assert.deepEqual([locked.holdings.length, codes(locked.holdings).includes('101'), codes(locked.holdings).includes('113')], [12, false, true]);
  const opened = firstBuy((h, last) => (h.highs[last] = h.closes[last - 1] * 1.1));
  assert.ok(codes(opened.holdings).includes('101'));
});

test('剛好等於門檻的日子，不會因為 Yahoo 還原價的微小浮動，這次算、下次不算', () => {
  /** 最後一天的還原係數差千萬分之六 */
  const shaken = (closes, noise) => {
    const s = stock(1, {}, closes);
    s.history.adjusts = s.history.adjusts.map((a, i) => (i === DAYS - 1 ? a * (1 + noise) : a));
    return s;
  };
  const both = (run) => [run(6e-7), run(-6e-7)];
  // 剛好離一年高點 5%：算在 5% 以內
  const near = [...new Array(DAYS - 40).fill(90), ...new Array(39).fill(100), 95];
  near.splice(DAYS - 30, 29, ...new Array(29).fill(94)); // 月線要在 95 以下
  assert.deepEqual(both((noise) => codes(buildPlan([shaken(near, noise)], upMarket).candidates)), [['1'], ['1']]);
  // 從最高 200 剛好跌到 170：回落 15%，算跌破
  const flat = rising.map((c, i) => (i < 241 ? c : i < DAYS - 1 ? 200 : 170));
  flat[241] = 130;
  for (let i = 242; i < 300; i++) flat[i] = Math.min(200, 130 * 1.01 ** (i - 241)); // 慢慢漲，才不會變成「漲太多」的警訊
  assert.deepEqual(both((noise) => buildPlan([shaken(flat, noise)], upMarket).holdings.map((h) => [h.stopPrice, h.waitedDays])), [[[170, 0]], [[170, 0]]]);
});
