// 算「策略對照」：台股雷達和常見技術指標策略比，出場規則與資金規則全部相同
import { backtestSide } from '../src/app/@service/backtest.ts';
import { monthlyReturns, monthlyStats, PORTFOLIO_SLOTS, simulatePortfolio } from '../src/app/@service/portfolio.ts';
import { findStrategySignals, STRATEGY_KEYS } from './indicator-strategies.mjs';

const RUNS = 100;
const SKIP_RATE = 0.15;

/** 固定種子的亂數，同樣的資料每次算出來都一樣 */
function seededRandom(seed) {
  let s = seed * 48271;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const average = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;
/** 由小到大排在中間的那個數 */
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

/**
 * @param results [{ code, name, history }]
 * @param market 0050 的 { dates, closes }，closes 要用還原股價（含息）
 */
export function buildCompare(results, market) {
  // 照代號排好，隨機漏掉的訊號才不會跟著下載順序變
  const stocks = [...results].sort((a, b) => a.code.localeCompare(b.code));
  const byCode = new Map(
    stocks.map((s) => [s.code, { ...s, index: new Map(s.history.fullDates.map((d, i) => [d, i])) }]),
  );
  const calendar = [...new Set(stocks.flatMap((s) => s.history.fullDates))].sort();

  // 收盤價 ÷ 進場價（把配息加回來，和 backtest.ts 的算法一致）
  const priceRatio = (trade, date) => {
    const { history, index } = byCode.get(trade.code);
    const i = index.get(date);
    if (i === undefined) return undefined;
    return (history.closes[i] * history.adjusts[i]) / (trade.entryPrice * history.adjusts[index.get(trade.entryDate)]);
  };

  const all = STRATEGY_KEYS.flatMap((key) =>
    ['LONG', 'SHORT'].map((side) => {
      const signals = stocks.map((s) => ({ ...s, indexes: findStrategySignals(key, s.history, side) }));
      const run = (s, indexes) => backtestSide(s.code, s.name, s.history, indexes, side).filter((t) => t.entryDate);
      return {
        key,
        side,
        trades: signals.flatMap((s) => run(s, s.indexes)),
        // 資金組合自己決定買不買，所以每個訊號都要有一筆獨立的交易可以選
        candidates: signals.flatMap((s) => s.indexes.flatMap((i) => run(s, [i]))),
      };
    }),
  );

  // 只比完整月份：從第一個訊號的下個月，到上個月
  const toMonth = (date) => date.slice(0, 7).replace('/', '-');
  const firstMonth = toMonth(all[0].trades.map((t) => t.signalDate).sort()[0]);
  const months = [...new Set(calendar.map(toMonth))].filter((m) => m > firstMonth).slice(0, -1);
  if (months.length < 12) throw new Error('不到 12 個完整月份，無法比較');

  // 每次隨機漏掉一些訊號，跑很多次取中間成績，避免成績只是剛好買到某幾檔
  const result = ({ trades, candidates }) => {
    const runs = Array.from({ length: RUNS }, (_, seed) => {
      const random = seededRandom(seed + 1);
      const picked = candidates.filter(() => random() >= SKIP_RATE);
      const monthly = monthlyReturns(calendar, simulatePortfolio(picked, priceRatio, calendar), months);
      return { monthly, ...monthlyStats(monthly) };
    }).sort((a, b) => a.annualPercent - b.annualPercent);
    const annualAt = (ratio) => Number(runs[Math.floor(RUNS * ratio)].annualPercent.toFixed(1));
    return {
      monthly: runs[RUNS / 2].monthly,
      // 回撤要另外取中間值；只看年化居中的那一次，數字會忽大忽小
      maxDrawdownPercent: Number(median(runs.map((r) => r.maxDrawdownPercent)).toFixed(1)),
      annualRange: [annualAt(0.1), annualAt(0.9)],
      trades: trades.length,
      averagePercent: Number(average(trades.map((t) => t.returnPercent)).toFixed(2)),
    };
  };

  const strategies = STRATEGY_KEYS.map((key) => ({ key, results: {} }));
  for (const item of all) strategies.find((s) => s.key === item.key).results[item.side] = result(item);
  return {
    slots: PORTFOLIO_SLOTS,
    runs: RUNS,
    skipPercent: SKIP_RATE * 100,
    months,
    strategies,
    market: monthlyReturns(market.dates, market.closes, months),
  };
}
