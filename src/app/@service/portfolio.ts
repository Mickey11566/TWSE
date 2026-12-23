/**
 * 把一筆一筆的交易變成「一筆資金、最多持有 N 檔」的組合成績（純函式）
 * scripts/build-trades.mjs 會用 Node 直接執行，所以不要 import Angular
 */
import type { TradeRecord, TradeSide } from '../models/backtest.model';
import type { MonthlyStats, StrategyResult } from '../models/portfolio.model';
import type { Report } from '../models/report.model';

/** 最多同時持有幾檔；檔數少報酬高、回撤也大，10～15 檔成績差不多 */
export const PORTFOLIO_SLOTS = 12;

/** 波動度 2.5% 的股票買一份（資金 ÷ 檔數），波動越小買越多，最多 1.25 份、最少 0.4 份 */
const SIZING = { baseVolatility: 2.5, min: 0.4, max: 1.25 };

/** 建議投入資金的比例 %；不知道波動度時買一份 */
export function positionPercent(volatility: number | null): number {
  const units = volatility ? Math.min(SIZING.max, Math.max(SIZING.min, SIZING.baseVolatility / volatility)) : 1;
  return (units / PORTFOLIO_SLOTS) * 100;
}

/** 買進優先順序：波動小的先買 */
export function byPriority(a: TradeRecord, b: TradeRecord): number {
  return (a.volatility ?? Infinity) - (b.volatility ?? Infinity) || a.code.localeCompare(b.code);
}

/**
 * 模擬資金組合，回傳每個交易日收盤後的淨值（起點 1）
 * - 滿了或沒錢就不買，同一檔不重複買；同一天多檔時依 byPriority 先後買
 * - 作多是開盤賣、收盤買，賣掉的錢當天可以用；作空是盤中回補，隔天才能用
 * @param priceRatio 某筆交易在某天的「收盤價 ÷ 進場價」（含股利），當天沒交易就回傳 undefined
 * @param calendar 全部交易日，YYYY/MM/DD 由舊到新
 */
export function simulatePortfolio(
  trades: TradeRecord[],
  priceRatio: (trade: TradeRecord, date: string) => number | undefined,
  calendar: string[],
): number[] {
  const entries = new Map<string, TradeRecord[]>();
  for (const t of [...trades].sort(byPriority)) {
    if (!t.entryDate) continue;
    if (!entries.has(t.entryDate)) entries.set(t.entryDate, []);
    entries.get(t.entryDate)!.push(t);
  }

  let cash = 1;
  let equity = 1;
  // cost：投入金額；value：目前價值
  const holding = new Map<string, { trade: TradeRecord; cost: number; value: number }>();
  const settle = (date: string, side: TradeSide) => {
    for (const [code, h] of holding) {
      if (h.trade.side !== side || h.trade.exitDate !== date) continue;
      cash += h.cost * (1 + h.trade.returnPercent / 100); // 已扣成本
      holding.delete(code);
    }
  };

  return calendar.map((date) => {
    settle(date, 'LONG');
    for (const trade of entries.get(date) ?? []) {
      if (holding.size >= PORTFOLIO_SLOTS) break;
      if (holding.has(trade.code)) continue;
      const target = (equity * positionPercent(trade.volatility)) / 100;
      const cost = Math.min(target, cash);
      if (cost < target * 0.3) break; // 剩下的錢太少，買了也沒意義
      cash -= cost;
      holding.set(trade.code, { trade, cost, value: cost });
    }
    settle(date, 'SHORT');
    equity = cash;
    for (const h of holding.values()) {
      const ratio = priceRatio(h.trade, date);
      // 作空：跌多少就賺多少
      if (ratio !== undefined) h.value = h.cost * (h.trade.side === 'SHORT' ? 2 - ratio : ratio);
      equity += h.value;
    }
    return equity;
  });
}

/** 每日淨值 → 指定月份的月報酬 %（月底和上個月底比） */
export function monthlyReturns(calendar: string[], equity: number[], months: string[]): number[] {
  const monthEnd = new Map<string, number>();
  const order: string[] = [];
  calendar.forEach((date, i) => {
    const month = date.slice(0, 7).replace('/', '-');
    if (!monthEnd.has(month)) order.push(month);
    monthEnd.set(month, equity[i]);
  });
  return months.map((month) => {
    const prev = order[order.indexOf(month) - 1];
    const base = prev === undefined ? equity[0] : monthEnd.get(prev)!;
    return Number(((monthEnd.get(month)! / base - 1) * 100).toFixed(2));
  });
}

/** 月報酬 % → 累積、年化、最大回撤 */
export function monthlyStats(returns: number[]): MonthlyStats {
  let value = 1;
  let peak = 1;
  let drawdown = 0;
  for (const r of returns) {
    value *= 1 + r / 100;
    peak = Math.max(peak, value);
    drawdown = Math.min(drawdown, value / peak - 1);
  }
  const n = returns.length;
  return {
    totalPercent: (value - 1) * 100,
    annualPercent: n ? (value ** (12 / n) - 1) * 100 : 0,
    maxDrawdownPercent: drawdown * 100,
  };
}

/** 多次模擬的中間成績；回撤另外取中間值，舊的資料檔沒有這欄就從月報酬算 */
export function strategyStats(result: StrategyResult): MonthlyStats {
  const stats = monthlyStats(result.monthly);
  return { ...stats, maxDrawdownPercent: result.maxDrawdownPercent ?? stats.maxDrawdownPercent };
}

/** 從 SURGE PRO 報表的月報酬表取出指定月份；有任何一個月缺資料就回傳 null */
export function reportMonthlyReturns(report: Report, months: string[]): number[] | null {
  const heatmap = report.sections.flatMap((s) => s.blocks).find((b) => b.kind === 'heatmap');
  if (!heatmap) return null;
  const years = new Map(heatmap.rows.map((r) => [r.year, r.months]));
  const values = months.map((m) => years.get(m.slice(0, 4))?.[Number(m.slice(5)) - 1] ?? null);
  return values.every((v) => v !== null) ? values : null;
}
