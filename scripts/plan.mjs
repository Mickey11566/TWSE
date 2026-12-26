// 算「操作單」：大盤在季線上時，從貼近一年高點的股票裡，挑波動小、還沒被炒熱的補滿 12 檔
// 停利放寬或縮緊看籌碼狀態（法人買賣超、融資使用率）和警訊（營收轉弱、漲太多、爆量）；跌破後等一根紅K再賣
// 大盤急跌時，另外用閒錢買跌最深的幾檔，抱幾天就賣（反彈單）；規則的數字在 src/app/@service/plan-rules.ts
// 成交時間：賣單都在開盤；一般買單在收盤（台股常常盤中弱、隔夜強，收盤買比較便宜），反彈單在開盤買
// 每天收盤後怎麼處理持股在 holding-rule.ts，持股健檢也用同一份
// 模擬持股從上一次公布的接著算，不會因為舊資料變動而改寫，做法在 plan-book.mjs
import { dailyChips } from '../src/app/@service/chip-history.ts';
import { belowAverageDays, holdingWarnings, startHolding, stopBasis, weakPeriods } from '../src/app/@service/holding-rule.ts';
import { PLAN_RULES as RULES, planWeight, trailingPercentOf } from '../src/app/@service/plan-rules.ts';
import { dailyRevenueGrowth } from '../src/app/@service/revenue-history.ts';
import { calcSMA, rollingMax, TIE } from '../src/app/@service/triple-signal.ts';
import { BUY_COST, openBook, SELL_COST, updateHolding, writeBook } from './plan-book.mjs';
import { fixedRandom } from './strategy-compare.mjs';

const RUNS = 100;
const SKIP_RATE = 0.15;
const CANDIDATE_LIMIT = 20;
const LOSER_LIMIT = 6;
const EXCLUDED = new Set(RULES.excluded.map((s) => s.code));

const round = (value, digits = 2) => Number(value.toFixed(digits));
const average = (list) => (list.length ? list.reduce((sum, v) => sum + v, 0) / list.length : 0);

/** 先算好每天要用的數字；opens、closes 是還原股價（含息），rawOpens、rawCloses 是實際股價 */
function prepare({ code, name, history }, chips, revenue) {
  const { adjusts, volumes, rawVolumes = volumes, volatility, fullDates } = history;
  const opens = history.opens.map((p, i) => p * adjusts[i]);
  const closes = history.closes.map((p, i) => p * adjusts[i]);
  const ma = calcSMA(closes, RULES.stockMaDays);
  const high = rollingMax(closes, RULES.yearHighDays);
  const amount = calcSMA(history.closes.map((c, i) => c * volumes[i]), 20);
  /** 停止交易的日子，Yahoo 會照抄前一天的價格，成交量是 0，買不到也賣不掉 */
  const isTraded = (i) => i !== undefined && volumes[i] > 0;
  /** 資料夠久、量夠大，實際上買得到 */
  const isLiquid = (i) => i >= RULES.yearHighDays && rawVolumes[i] >= RULES.minVolumeLots * 1000 && amount[i] >= RULES.minAverageAmount;
  const isCandidate = (i) => isLiquid(i) && closes[i] > ma[i] * (1 + TIE) && closes[i] > high[i] * (1 - RULES.nearHighPercent / 100) * (1 - TIE);
  const index = new Map(fullDates.map((date, i) => [date, i]));
  /** 後來配股、減資過的，現在看到的股價是當時的幾倍；沒有成交的日子看前一天的 */
  let shareRate = 1;
  const shareRates = volumes.map((volume, i) => (shareRate = volume > 0 ? rawVolumes[i] / volume : shareRate));
  const warningsAt = holdingWarnings(history, dailyRevenueGrowth(revenue, code, fullDates));
  const hasWarning = closes.map((_, i) => warningsAt(i).length > 0);
  return { code, name, exDate: history.actions?.next ?? null, opens, closes, rawOpens: history.opens, rawCloses: history.closes, shareRates, dates: fullDates, volatility, amount, isTraded, isLiquid, isCandidate, index, chips: dailyChips(chips, code, history), warningsAt, hasWarning };
}

/** 某一天的候選股，優先的排前面：波動名次＋成交額名次，加起來越小越優先 */
function rankCandidates(stocks, date) {
  const list = stocks.flatMap((stock) => {
    const i = stock.index.get(date);
    return i !== undefined && stock.isCandidate(i) ? [{ stock, volatility: stock.volatility[i], amount: stock.amount[i], chip: stock.chips[i] }] : [];
  });
  const rankBy = (key) => new Map([...list].sort((a, b) => a[key] - b[key]).map((c, rank) => [c, rank]));
  const calm = rankBy('volatility');
  const quiet = rankBy('amount');
  const score = (c) => calm.get(c) + quiet.get(c);
  return list.sort((a, b) => score(a) - score(b) || a.stock.code.localeCompare(b.stock.code));
}

/** 大盤急跌那天的反彈候選：近幾天跌超過門檻的，跌越深排越前面 */
function rankLosers(stocks, date) {
  const { stockDays, stockDropPercent } = RULES.rebound;
  const list = stocks.flatMap((stock) => {
    const i = stock.index.get(date);
    if (i === undefined || !stock.isLiquid(i)) return [];
    const changePercent = (stock.closes[i] / stock.closes[i - stockDays] - 1) * 100;
    return changePercent < -stockDropPercent - TIE * 100 ? [{ stock, changePercent }] : [];
  });
  return list.sort((a, b) => a.changePercent - b.changePercent || a.stock.code.localeCompare(b.stock.code));
}

/** 這個成交價比前一天收盤漲跌幾 %；鎖在漲停買不到，鎖在跌停賣不掉 */
const changeFrom = ({ closes }, i, price) => (price / closes[i - 1] - 1) * 100;
const isLockedUp = (stock, i, price) => changeFrom(stock, i, price) > RULES.lockedPercent;
const isLockedDown = (stock, i, price) => changeFrom(stock, i, price) < -RULES.lockedPercent;

/** 反彈單抱滿天數了 */
const isExpired = (h) => h.heldDays >= RULES.rebound.holdDays;

/** 這檔要投入多少錢；剩下的錢太少、買了也沒意義時回傳 0 */
function affordable(equity, cash, { volatility, chip }) {
  const target = (equity * planWeight(volatility, chip.state)) / 100;
  const cost = Math.min(target, cash);
  return cost < target * 0.3 ? 0 : cost;
}

/** 反彈單每檔投入固定比例；剩下的錢不到一半就不買 */
function reboundCost(equity, cash) {
  const target = (equity * RULES.rebound.sizePercent) / 100;
  const cost = Math.min(target, cash);
  return cost < target / 2 ? 0 : cost;
}

/**
 * 每天照規則操作
 * @param days 每個交易日的 { date, belowDays, candidates, losers }，由舊到新
 *   belowDays：大盤連續在季線下幾天，0 代表在季線上；losers：急跌時的反彈候選，平常是空的
 * @param isSkipped 回傳 true 代表這次假裝漏掉這檔，用來測試成績是不是靠運氣
 * @param start 從哪個狀態開始；沒給就是空手
 * @param start.isBook 接著帳本算：第一天的買單公布過，之後幾天（網站漏了幾天沒更新）的沒有，要標出來
 */
function simulate(days, isSkipped = () => false, start = {}) {
  let { cash = 1, equity = 1, orders = [], reboundOrders = [] } = start;
  const holding = new Map(start.holding);
  const rebounds = new Map(start.rebounds);
  const closed = [];
  const curve = [];
  for (const [n, { date, belowDays, candidates, losers }] of days.entries()) {
    const isUnpublished = !!start.isBook && n > 0;
    // 開盤先賣：昨天收盤決定要賣的；停止交易就等恢復交易那天
    const soldToday = new Set(); // 當天不買回；昨晚公布的買單裡不會有它，帳本要和公布的一樣
    for (const h of [...holding.values()]) {
      const i = h.stock.index.get(date);
      if (!h.exitReason || !h.stock.isTraded(i)) continue;
      cash += h.shares * h.stock.opens[i] * SELL_COST;
      closed.push({ ...h, exitIndex: i, isLate: isUnpublished });
      holding.delete(h.stock.code);
      soldToday.add(h.stock.code);
    }
    const soldRebounds = new Set();
    for (const h of [...rebounds.values()]) {
      const i = h.stock.index.get(date);
      if (!isExpired(h) || !h.stock.isTraded(i) || isLockedDown(h.stock, i, h.stock.opens[i])) continue;
      cash += h.shares * h.stock.opens[i] * SELL_COST;
      closed.push({ ...h, exitIndex: i, exitReason: 'REBOUND', isLate: isUnpublished });
      rebounds.delete(h.stock.code);
      soldRebounds.add(h.stock.code);
    }
    // 一般買單：照昨天收盤的順序補滿空位，用今天的收盤價成交；錢先留給它，剩下的才買反彈單
    for (const order of orders) {
      const { stock } = order;
      if (holding.size >= RULES.slots) break;
      const i = stock.index.get(date);
      if (!stock.isTraded(i) || holding.has(stock.code) || soldToday.has(stock.code) || isSkipped(stock.code, date)) continue;
      const price = stock.closes[i];
      if (isLockedUp(stock, i, price)) continue;
      const cost = affordable(equity, cash, order);
      if (!cost) break;
      cash -= cost;
      holding.set(stock.code, { ...startHolding(price), stock, entryIndex: i, rawPrice: stock.rawCloses[i], shares: cost / (price * BUY_COST), close: price, isUnpublished });
    }
    // 反彈單：用今天的開盤價成交；今天剛賣掉的不買回
    for (const { stock } of reboundOrders) {
      const { code } = stock;
      if (rebounds.size >= RULES.rebound.slots) break;
      const i = stock.index.get(date);
      if (!stock.isTraded(i) || holding.has(code) || rebounds.has(code) || soldToday.has(code) || soldRebounds.has(code)) continue;
      const price = stock.opens[i];
      if (isSkipped(code, date) || isLockedUp(stock, i, price)) continue;
      const cost = reboundCost(equity, cash);
      if (!cost) break;
      cash -= cost;
      rebounds.set(code, { stock, entryIndex: i, price, rawPrice: stock.rawOpens[i], shares: cost / (price * BUY_COST), close: price, heldDays: 0, isUnpublished });
    }
    // 收盤：更新出場價，看明天開盤要不要賣
    equity = cash;
    for (const h of holding.values()) {
      const i = h.stock.index.get(date);
      if (i !== undefined) updateHolding(h, i, belowDays);
      equity += h.shares * h.close;
    }
    for (const h of rebounds.values()) {
      const i = h.stock.index.get(date);
      if (i !== undefined) {
        h.close = h.stock.closes[i];
        h.heldDays++;
      }
      equity += h.shares * h.close;
    }
    curve.push(equity);
    orders = belowDays ? [] : candidates;
    reboundOrders = losers;
  }
  return { cash, equity, holding, rebounds, closed, orders, reboundOrders, curve };
}

/** 每日淨值 → 年化、累積、最大回撤 % */
function curveStats(dates, curve) {
  const years = (new Date(dates.at(-1)) - new Date(dates[0])) / (365.25 * 86_400_000);
  const total = curve.at(-1) / curve[0];
  let peak = 0;
  let drawdown = 0;
  for (const value of curve) {
    peak = Math.max(peak, value);
    drawdown = Math.min(drawdown, value / peak - 1);
  }
  return { annualPercent: round((total ** (1 / years) - 1) * 100, 1), totalPercent: round((total - 1) * 100, 1), maxDrawdownPercent: round(drawdown * 100, 1) };
}

/**
 * 明天要買哪幾檔：照順序補滿空位，錢用完就停；剩下的錢再買反彈單
 * 賣股票拿回的錢用今天收盤價估算
 * @returns 代號 → 投入總資金的幾 %；一般的和反彈單分開
 */
function nextBuys({ cash, equity, holding, rebounds, orders, reboundOrders }) {
  const leaving = [...holding.values()].filter((h) => h.exitReason);
  const expired = [...rebounds.values()].filter(isExpired);
  let free = RULES.slots - holding.size + leaving.length;
  let money = cash + [...leaving, ...expired].reduce((sum, h) => sum + h.shares * h.close * SELL_COST, 0);
  const buys = new Map();
  for (const order of orders) {
    const { stock } = order;
    if (holding.has(stock.code)) continue;
    const cost = free > 0 ? affordable(equity, money, order) : 0;
    if (!cost) break;
    buys.set(stock.code, (cost / equity) * 100);
    money -= cost;
    free--;
  }
  const reboundBuys = new Map();
  let reboundFree = RULES.rebound.slots - rebounds.size + expired.length;
  for (const { stock } of reboundOrders) {
    if (holding.has(stock.code) || rebounds.has(stock.code)) continue;
    const cost = reboundFree > 0 ? reboundCost(equity, money) : 0;
    if (!cost) break;
    reboundBuys.set(stock.code, (cost / equity) * 100);
    money -= cost;
    reboundFree--;
  }
  return { buys, reboundBuys };
}

/** 扣掉成本後的報酬 % */
const netReturn = (h, price) => round(((price * SELL_COST) / (h.price * BUY_COST) - 1) * 100);

/** 畫面要顯示的籌碼狀態 */
const toChip = ({ state, flowPercent, marginPercent }, hasWarning) => ({
  state,
  flowPercent: flowPercent === null ? null : round(flowPercent, 1),
  marginPercent: marginPercent === null ? null : round(marginPercent, 1),
  trailingPercent: trailingPercentOf(state, hasWarning),
});

/** 今天有哪些警訊 */
const todayWarnings = (stock) => stock.warningsAt(stock.dates.length - 1);

/** 買單沒有公布過的才標 */
const unpublished = ({ isUnpublished }) => (isUnpublished ? { isUnpublished } : {});

const toHolding = (h, equity) => {
  const rawClose = h.stock.rawCloses.at(-1);
  const toRaw = (price) => round((price * rawClose) / h.stock.closes.at(-1)); // 還原股價 → 現在看到的股價
  return {
    code: h.stock.code,
    name: h.stock.name,
    entryDate: h.stock.dates[h.entryIndex],
    entryPrice: round(h.rawPrice),
    lastPrice: round(rawClose),
    returnPercent: netReturn(h, h.close),
    weightPercent: round(((h.shares * h.close) / equity) * 100, 1),
    highPrice: toRaw(h.high),
    stopPrice: toRaw(h.stop),
    stopBasis: stopBasis(h, h.chip.state, h.hasWarning),
    stopReturnPercent: netReturn(h, h.stop),
    exitReason: h.exitReason,
    waitedDays: h.breach && !h.exitReason ? h.breach.waited : null,
    warnings: todayWarnings(h.stock),
    exDate: h.stock.exDate,
    chip: toChip(h.chip, h.hasWarning),
    ...unpublished(h),
  };
};

const toRebound = (h, equity) => ({
  code: h.stock.code,
  name: h.stock.name,
  entryDate: h.stock.dates[h.entryIndex],
  entryPrice: round(h.rawPrice),
  lastPrice: round(h.stock.rawCloses.at(-1)),
  returnPercent: netReturn(h, h.close),
  weightPercent: round(((h.shares * h.close) / equity) * 100, 1),
  heldDays: h.heldDays,
  isLeaving: isExpired(h),
  ...unpublished(h),
});

/** @param today 這份操作單的日期；賣單沒有公布過的（網站漏了幾天沒更新）記下來，畫面才會叫還抱著的人賣 */
const toTrade = (h, today) => ({
  code: h.stock.code,
  name: h.stock.name,
  entryDate: h.stock.dates[h.entryIndex],
  entryPrice: round(h.rawPrice),
  exitDate: h.stock.dates[h.exitIndex],
  exitPrice: round(h.stock.rawOpens[h.exitIndex]),
  returnPercent: netReturn(h, h.stock.opens[h.exitIndex]),
  exitReason: h.exitReason,
  ...unpublished(h),
  ...(h.isLate && { lateExit: today }),
});

/**
 * 每個月最後一個交易日的總資金和 0050，都以模擬開始前為 1；畫月報酬用
 * @param marketStart 模擬開始前一天的 0050；從這裡算起，每年的報酬才和一般說的全年一樣
 * @param saved 上次公布的；那時算過的月份照舊，不會跟著舊資料變動
 * @param curve 每天的總資金，最後一筆對到 dates 的最後一天
 */
function monthEnds(dates, marketCurve, marketStart, curve, saved = []) {
  const equityOf = new Map(saved.map(({ month, equity }) => [month, equity]));
  curve.forEach((equity, i) => equityOf.set(dates[dates.length - curve.length + i].slice(0, 7), round(equity, 5)));
  const marketOf = new Map(dates.map((date, i) => [date.slice(0, 7), round(marketCurve[i] / marketStart, 5)]));
  return [...equityOf].map(([month, equity]) => ({ month, equity, market: marketOf.get(month) }));
}

/**
 * @param stocks [{ code, name, history }]，history 是 parseYahooChart 的結果
 * @param market 0050 的 history
 * @param restricted 正在被處置的股票：代號 → 處置到哪一天
 * @param chips 籌碼歷史（chips.mjs）；沒有的話全部當成「普通」
 * @param revenue 每月營收（revenue.mjs）；沒有的話不判斷營收轉弱
 * @param previous 上一次公布的操作單，從它的帳本接著算；沒有就從頭模擬
 * @param runCount 成績要模擬幾次；測試用少一點才快
 */
export function buildPlan(stocks, market, restricted = new Map(), chips = null, revenue = null, previous = null, runCount = RUNS) {
  const prepared = stocks.filter((s) => !EXCLUDED.has(s.code)).map((s) => prepare(s, chips, revenue));
  const marketCloses = market.closes.map((c, i) => c * market.adjusts[i]);
  const marketMa = calcSMA(marketCloses, RULES.marketMaDays);
  const shortMa = calcSMA(marketCloses, 20); // 操作單不看這條，給 AI 量化策略頁用

  const start = market.fullDates.findIndex((d) => d >= RULES.simulateFrom);
  const firstDate = market.fullDates[Math.max(start, RULES.marketMaDays)];
  const belowOn = belowAverageDays(marketCloses);
  const marketChange = (i) => (marketCloses[i] / marketCloses[i - RULES.rebound.marketDays] - 1) * 100;
  const isCrash = (i) => marketChange(i) < -RULES.rebound.marketDropPercent;
  const days = market.fullDates.flatMap((date, i) =>
    date < firstDate
      ? []
      : [{ date, belowDays: belowOn[i], candidates: rankCandidates(prepared, date), losers: isCrash(i) ? rankLosers(prepared, date) : [] }],
  );
  const dates = days.map((d) => d.date);

  const book = openBook(previous, prepared, days);
  const main = book ? simulate(book.days, undefined, { ...book.start, isBook: true }) : simulate(days);
  // 每次隨機漏掉 15% 的股票，跑很多次取中間成績，避免只是剛好買到某幾檔；excluded 是完全不買的股票
  const manyRuns = (excluded) => {
    const runs = Array.from({ length: runCount }, (_, run) => {
      const isSkipped = (code, date) => code === excluded || fixedRandom(`${run} ${code} ${date}`) < SKIP_RATE;
      return curveStats(dates, simulate(days, isSkipped).curve);
    });
    return (key, ratio) => runs.map((r) => r[key]).sort((a, b) => a - b)[Math.floor(runCount * ratio)];
  };
  const at = manyRuns();

  const holdings = [...main.holding.values()].map((h) => toHolding(h, main.equity));
  const { buys, reboundBuys } = nextBuys(main);
  const restrictedUntil = (code) => (restricted.get(code) > dates.at(-1) ? restricted.get(code) : null);
  const candidates = days.at(-1).candidates.slice(0, CANDIDATE_LIMIT).map(({ stock, volatility, amount, chip }) => {
    const buyPercent = buys.get(stock.code) ?? 0;
    return {
      code: stock.code,
      name: stock.name,
      lastPrice: round(stock.rawCloses.at(-1)),
      volatility: round(volatility),
      averageAmount: Math.round(amount),
      weightPercent: round(planWeight(volatility, chip.state), 1),
      chip: toChip(chip, stock.hasWarning.at(-1)),
      warnings: todayWarnings(stock),
      exDate: stock.exDate,
      action: main.holding.has(stock.code) ? 'HOLDING' : buyPercent ? 'BUY' : 'WAIT',
      buyPercent: round(buyPercent, 1),
      restrictedUntil: restrictedUntil(stock.code),
    };
  });

  const closed = [...main.closed.map((h) => toTrade(h, dates.at(-1))), ...(book?.closed ?? [])].sort((a, b) => b.exitDate.localeCompare(a.exitDate) || a.code.localeCompare(b.code));
  const lastDay = market.closes.length - 1;
  const reboundTrades = closed.filter((t) => t.exitReason === 'REBOUND').map((t) => t.returnPercent);
  const rebound = {
    isActive: isCrash(lastDay),
    marketChangePercent: round(marketChange(lastDay), 1),
    candidates: days.at(-1).losers.slice(0, LOSER_LIMIT).map(({ stock: { code, name, rawCloses }, changePercent }) => ({
      code,
      name,
      lastPrice: round(rawCloses.at(-1)),
      changePercent: round(changePercent, 1),
      action: main.holding.has(code) || main.rebounds.has(code) ? 'HOLDING' : reboundBuys.has(code) ? 'BUY' : 'WAIT',
      buyPercent: round(reboundBuys.get(code) ?? 0, 1),
      restrictedUntil: restrictedUntil(code),
    })),
    holdings: [...main.rebounds.values()].map((h) => toRebound(h, main.equity)),
    stats: {
      trades: reboundTrades.length,
      winRate: round((reboundTrades.filter((r) => r > 0).length / (reboundTrades.length || 1)) * 100, 1),
      averagePercent: round(average(reboundTrades), 1),
    },
  };
  const wins = closed.filter((t) => t.returnPercent > 0);
  const losses = closed.filter((t) => t.returnPercent <= 0);
  const [best] = [...wins].sort((a, b) => b.returnPercent - a.returnPercent);
  const scale = market.closes.at(-1) / marketCloses.at(-1);
  // 定案日以前是回測（看過那段歷史才選的規則），以後的成績才看得出準不準
  const decided = Math.max(0, dates.findLastIndex((d) => d <= RULES.decidedOn));
  const passed = dates.length - main.curve.length; // 帳本裡已經走過的天數
  const decidedEquity = decided < passed ? previous.book.decidedEquity : main.curve[decided - passed];
  const marketCurve = marketCloses.slice(-dates.length);
  const growth = (now, before) => round((now / before - 1) * 100, 1);
  // 同一天重算時帳本沒有往下走，但今天的收盤價可能補正過，所以最後一天一定重算；上次的帳本還沒有每月淨值就從頭模擬一次
  const endsOf = (curve, saved) => monthEnds(dates, marketCurve, marketCloses.at(-dates.length - 1), curve, saved);
  const months = book && previous.months ? endsOf(main.curve.length ? main.curve : [main.equity], previous.months) : endsOf(book ? simulate(days).curve : main.curve);
  return {
    startDate: dates[0],
    chipDate: chips?.weeks.findLast((w) => w < dates.at(-1)) ?? null,
    revenueMonth: revenue?.months.at(-1) ?? null,
    market: { close: round(market.closes.at(-1)), average: round(marketMa.at(-1) * scale), average20: round(shortMa.at(-1) * scale), isUp: !days.at(-1).belowDays, belowDays: days.at(-1).belowDays, weakPeriods: weakPeriods(market.fullDates, belowOn) },
    cashPercent: round((main.cash / main.equity) * 100, 1),
    holdings,
    candidates,
    rebound,
    closed,
    stats: {
      annualPercent: at('annualPercent', 0.5),
      totalPercent: at('totalPercent', 0.5),
      maxDrawdownPercent: at('maxDrawdownPercent', 0.5),
      annualRange: [at('annualPercent', 0.1), at('annualPercent', 0.9)],
      winRate: round((wins.length / (closed.length || 1)) * 100, 1),
      averageWinPercent: round(average(wins.map((t) => t.returnPercent)), 1),
      averageLossPercent: round(average(losses.map((t) => t.returnPercent)), 1),
      best: best ? { code: best.code, name: best.name, returnPercent: best.returnPercent, annualWithout: manyRuns(best.code)('annualPercent', 0.5) } : null,
    },
    marketStats: curveStats(dates, marketCurve),
    months,
    live: { days: dates.length - 1 - decided, percent: growth(main.equity, decidedEquity), marketPercent: growth(marketCurve.at(-1), marketCurve[decided]) },
    book: { ...writeBook(main, dates.at(-1), decidedEquity, book ? (previous.book.since ?? null) : undefined), changed: book?.changed ?? [] },
  };
}
