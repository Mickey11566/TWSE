/**
 * 出場規則與回測（純函式，方便單元測試），作多、作空共用
 *
 * 作多規則：
 * 1. 第 i 天收盤後出現訊號 → 「隔天（i+1）收盤價」買進
 *    （收盤後才知道訊號，用當天收盤價買等於偷看答案；台股常常盤中弱、隔夜強，所以隔天收盤買比開盤便宜）
 *    隔天收盤鎖漲停買不到，這次就不買，等下一個訊號
 *    訊號出現在最後一天 → 還沒有隔天資料，狀態為「待進場」
 * 2. 從買進當天起，每天收盤檢查有沒有跌破出場價
 *    出場價 = 取較高的那個：
 *    - 停損：買進價 × (1 - 停損%)
 *    - 移動停利：買進後最高的收盤價 × (1 - 回落%)，會跟著股價往上調；有股價警訊時回落幅度縮小，只升不降
 *    跌破後不馬上賣：等到收紅（收盤高於開盤）那天，「隔天開盤」賣出；最多等 5 個交易日
 * 3. 還沒出場的用最新收盤價計算目前報酬（持有中）
 * 4. 報酬含股利，並扣掉手續費、證交稅與滑價
 * 5. 同一檔股票持有中不會重複進場，出場後才會再找下一個訊號
 *
 * 作空：方向相反，在隔天開盤放空，並且盤中一碰到出場價就回補（虧損沒有上限，不等收盤）；
 * 另外扣融券手續費；除息造成的下跌不算獲利，因為放空的人要補還股利
 */
import type {
  BacktestConfig,
  BacktestSummary,
  DailyBars,
  ExitReason,
  TradeRecord,
  TradeSide,
} from '../models/backtest.model';
import type { StockHistory } from '../models/triple-signal.model';
import { TIE } from './triple-signal.ts';

const LOCKED_PERCENT = 9.5; // 收盤漲超過這個 % 當作鎖漲停，買不到
const COST = { feePercent: 0.1425, taxPercent: 0.3, slippagePercent: 0.1 };

/** 出場規則；數字來自 2008～2026 年、八組股票資料的研究，附近的數字成績都差不多，不用再微調 */
export const BACKTEST_CONFIGS: Record<TradeSide, BacktestConfig> = {
  LONG: { ...COST, entryOnClose: true, stopLossPercent: 10, trailingPercent: 15, warningTightenPercent: 5, exitOnClose: true, exitWaitDays: 5, borrowFeePercent: 0 },
  SHORT: { ...COST, entryOnClose: false, stopLossPercent: 7, trailingPercent: 10, warningTightenPercent: 0, exitOnClose: false, exitWaitDays: 0, borrowFeePercent: 0.08 },
};

const round2 = (v: number) => Number(v.toFixed(2));

/** 扣掉買賣成本後的報酬 %；作空以放空金額為基準 */
export function netReturnPercent(
  entry: number,
  exit: number,
  config: BacktestConfig,
  side: TradeSide = 'LONG',
): number {
  const buyCost = (config.feePercent + config.slippagePercent) / 100;
  const sellCost = (config.feePercent + config.taxPercent + config.slippagePercent) / 100;
  if (side === 'SHORT') {
    const proceeds = entry * (1 - sellCost - config.borrowFeePercent / 100);
    return ((proceeds - exit * (1 + buyCost)) / entry) * 100;
  }
  const cost = entry * (1 + buyCost);
  return ((exit * (1 - sellCost) - cost) / cost) * 100;
}

/**
 * 依訊號日逐筆模擬交易
 * @param signalIndexes 符合進場條件的日子（bars 的 index，由小到大）
 */
export function runBacktest(
  code: string,
  name: string,
  bars: DailyBars,
  signalIndexes: number[],
  side: TradeSide = 'LONG',
  config: BacktestConfig = BACKTEST_CONFIGS[side],
): TradeRecord[] {
  const trades: TradeRecord[] = [];
  const lastIndex = bars.closes.length - 1;
  if (lastIndex < 0) return trades;
  const sign = side === 'SHORT' ? -1 : 1; // 作空時，價格往下才是賺
  const lastPrice = round2(bars.closes[lastIndex]);
  let busyUntil = -1; // 持有到哪一天（index），這天以前的訊號略過

  for (const signalIndex of signalIndexes) {
    if (signalIndex < busyUntil || signalIndex > lastIndex) continue;

    const volatility = bars.volatility?.[signalIndex];
    const base = {
      code,
      name,
      side,
      signalDate: bars.dates[signalIndex],
      volatility: Number.isFinite(volatility) ? round2(volatility!) : null,
      lastPrice,
    };
    const entryIndex = signalIndex + 1;
    // 訊號在最後一天：明天才會進場；最後一天還沒收盤：今天收盤才會買
    if (entryIndex > lastIndex || (config.entryOnClose && bars.isUnfinished && entryIndex === lastIndex)) {
      trades.push({
        ...base,
        entryDate: null,
        entryPrice: round2(bars.closes[signalIndex]),
        status: 'PENDING',
        stopPrice: null,
        exitReason: null,
        exitDate: null,
        exitPrice: null,
        returnPercent: 0,
      });
      break;
    }

    // 以下價格都換算成「進場當天的水準」（把之後的配息加回來），最後再換回當天看到的價格
    const adjust = (i: number) => (bars.adjusts ? bars.adjusts[i] / bars.adjusts[entryIndex] : 1);
    const entry = config.entryOnClose ? bars.closes[entryIndex] : bars.opens[entryIndex];
    const isLocked = (entry / (bars.closes[signalIndex] * adjust(signalIndex)) - 1) * 100 > LOCKED_PERCENT;
    if (config.entryOnClose && isLocked) continue;
    const stopLoss = entry * (1 - (sign * config.stopLossPercent) / 100);
    let best = entry; // 進場後最好的收盤價
    /** 照第 i 天的狀況算移動停利價 */
    const trailingAt = (i: number) =>
      best * (1 - (sign * (config.trailingPercent - (bars.warned?.[i] ? config.warningTightenPercent : 0))) / 100);
    let trailing = best * (1 - (sign * config.trailingPercent) / 100);
    const isTrailing = () => sign * (trailing - stopLoss) > stopLoss * TIE; // 兩個價格剛好一樣時算停損
    const stop = () => (isTrailing() ? trailing : stopLoss);
    /** 碰到出場價了（剛好等於也算） */
    const isHit = (price: number) => sign * (price - stop()) <= stop() * TIE;

    let exitIndex = -1;
    let exitPrice: number | null = null;
    let exiting = false; // 最後一天收盤才決定要賣，明天開盤賣
    let waited = -1; // 跌破出場價後等收紅等了幾個交易日；-1＝還沒跌破
    let exitReason: ExitReason | null = null;

    for (let i = entryIndex; i <= lastIndex; i++) {
      const open = bars.opens[i] * adjust(i);
      const close = bars.closes[i] * adjust(i);
      const worst = (side === 'SHORT' ? bars.highs[i] : bars.lows[i]) * adjust(i);
      if (!config.exitOnClose && (isHit(open) || isHit(worst))) {
        exitReason = isTrailing() ? 'TRAILING' : 'STOP';
        exitIndex = i;
        exitPrice = isHit(open) ? open : stop(); // 跳空超過出場價，只能用開盤價
      } else if (config.exitOnClose && (waited >= 0 || isHit(close))) {
        waited++;
        exitReason ??= isTrailing() ? 'TRAILING' : 'STOP';
        const isRed = waited > 0 && close > open; // 跌破當天不算
        if (isRed || waited >= config.exitWaitDays) {
          if (i === lastIndex) exiting = true;
          else {
            exitIndex = i + 1;
            exitPrice = bars.opens[exitIndex] * adjust(exitIndex);
          }
        }
      }
      if (exiting || exitPrice !== null) break;
      if (sign * (close - best) > 0) best = close;
      if (sign * (trailingAt(i) - trailing) > 0) trailing = trailingAt(i); // 作多只升不降，作空只降不升
    }

    const isClosed = exitPrice !== null;
    const isWaiting = !isClosed && !exiting && waited >= 0;
    const finalPrice = exitPrice ?? bars.closes[lastIndex] * adjust(lastIndex);
    const returnPercent = round2(netReturnPercent(entry, finalPrice, config, side));
    trades.push({
      ...base,
      entryDate: bars.dates[entryIndex],
      entryPrice: round2(entry),
      status: isClosed ? (returnPercent > 0 ? 'PROFIT' : 'LOSS') : exiting ? 'EXITING' : isWaiting ? 'WAITING' : 'OPEN',
      ...(isWaiting && { waitedDays: waited }),
      ...(!isClosed && side === 'LONG' && bars.warned?.[lastIndex] && { isWarned: true }),
      stopPrice: isClosed ? null : round2(stop() / adjust(lastIndex)),
      exitReason,
      exitDate: isClosed ? bars.dates[exitIndex] : null,
      exitPrice: isClosed ? round2(exitPrice! / adjust(exitIndex)) : null,
      returnPercent,
    });

    // 出場當天（開盤就賣掉了）起的訊號可以再進場；持有中就不再進場
    busyUntil = isClosed ? exitIndex : lastIndex + 1;
  }

  return trades;
}

/** 用股價資料回測單一方向 */
export function backtestSide(
  code: string,
  name: string,
  history: StockHistory,
  signalIndexes: number[],
  side: TradeSide,
): TradeRecord[] {
  return runBacktest(code, name, { ...history, dates: history.fullDates }, signalIndexes, side);
}

/** 是否已出場 */
export function isClosed(trade: TradeRecord): boolean {
  return trade.status === 'PROFIT' || trade.status === 'LOSS';
}

/** 獲利總結（每筆投入相同金額，不含待進場） */
export function summarizeTrades(all: TradeRecord[]): BacktestSummary {
  const trades = all.filter((t) => t.status !== 'PENDING');
  const closed = trades.filter(isClosed);
  const profits = closed.filter((t) => t.status === 'PROFIT');
  const losses = closed.filter((t) => t.status === 'LOSS');
  const average = (list: TradeRecord[]) =>
    list.length > 0 ? round2(list.reduce((sum, t) => sum + t.returnPercent, 0) / list.length) : null;

  return {
    totalTrades: trades.length,
    pendingCount: all.length - trades.length,
    profitCount: profits.length,
    lossCount: losses.length,
    openCount: trades.length - closed.length,
    winRate: closed.length > 0 ? round2((profits.length / closed.length) * 100) : null,
    averageWinPercent: average(profits),
    averageLossPercent: average(losses),
    averageReturnPercent: average(trades),
  };
}
