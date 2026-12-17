/**
 * 三條件起漲回測（純函式，方便單元測試）
 *
 * 規則：
 * 1. 第 i 天收盤後算出符合三條件 → 「隔天（i+1）開盤價」買進
 *    （收盤後才知道訊號，用當天收盤價買等於偷看答案）
 *    訊號出現在最後一天 → 還沒有隔天資料，狀態為「待進場」
 * 2. 從買進當天開始每天檢查：
 *    - 開盤就跳空跌破停損價 → 用開盤價停損；盤中跌到 → 用停損價
 *    - 開盤就跳空超過停利價 → 用開盤價停利；盤中漲到 → 用停利價
 *    - 同一天兩個都碰到 → 當作停損（保守估計）
 * 3. 還沒出場的用最新收盤價計算目前報酬（持有中）
 * 4. 報酬會扣掉手續費與證交稅
 * 5. 同一檔股票持有中不會重複進場，出場後才會再找下一個訊號
 */

export type TradeStatus = 'PENDING' | 'OPEN' | 'TAKE_PROFIT' | 'STOP_LOSS';

export interface BacktestConfig {
  stopLossPercent: number; // 停損 %
  takeProfitPercent: number; // 停利 %
  feePercent: number; // 手續費 %（買、賣各收一次）
  taxPercent: number; // 證交稅 %（賣出時收）
}

export const DEFAULT_BACKTEST_CONFIG: BacktestConfig = {
  stopLossPercent: 5,
  takeProfitPercent: 20,
  feePercent: 0.1425,
  taxPercent: 0.3,
};

/** 回測需要的日 K 資料（陣列長度要一樣，日期格式 YYYY/MM/DD） */
export interface DailyBars {
  dates: string[];
  opens: number[];
  closes: number[];
  highs: number[];
  lows: number[];
}

/** 一筆交易（入選紀錄的一列） */
export interface TradeRecord {
  code: string;
  name: string;
  signalDate: string; // 入選日期（訊號出現那天）
  entryDate: string | null; // 買進日期（隔天）；待進場時為 null
  entryPrice: number; // 買進價（隔天開盤）；待進場時為訊號日收盤價，只供參考
  status: TradeStatus;
  exitDate: string | null; // 達成日期（停利 / 停損那天）
  exitPrice: number | null;
  lastPrice: number; // 最新收盤價（持有中用來算報酬）
  grossReturnPercent: number; // 未扣成本報酬 %
  returnPercent: number; // 扣成本後報酬 %
}

export interface BacktestSummary {
  totalTrades: number; // 已進場的筆數（不含待進場）
  pendingCount: number;
  takeProfitCount: number;
  stopLossCount: number;
  openCount: number;
  winRate: number | null; // 已出場中停利的比例 %
  closedReturnPercent: number; // 已出場報酬加總 %（扣成本）
  openReturnPercent: number; // 持有中未實現報酬加總 %（扣成本）
  averageReturnPercent: number | null; // 全部交易的平均報酬 %（扣成本）
  costPercent: number; // 交易成本總共吃掉多少 %
}

const round2 = (v: number) => Number(v.toFixed(2));

/** 扣掉買賣成本後的報酬 % */
export function netReturnPercent(entry: number, exit: number, config: BacktestConfig): number {
  const cost = entry * (1 + config.feePercent / 100);
  const proceeds = exit * (1 - (config.feePercent + config.taxPercent) / 100);
  return ((proceeds - cost) / cost) * 100;
}

/**
 * 依訊號日逐筆模擬交易
 * @param signalIndexes 符合三條件的日子（bars 的 index，由小到大）
 */
export function runBacktest(
  code: string,
  name: string,
  bars: DailyBars,
  signalIndexes: number[],
  config: BacktestConfig = DEFAULT_BACKTEST_CONFIG,
): TradeRecord[] {
  const trades: TradeRecord[] = [];
  const lastIndex = bars.closes.length - 1;
  if (lastIndex < 0) return trades;
  const lastPrice = bars.closes[lastIndex];
  let busyUntil = -1; // 持有到哪一天（index），這天以前的訊號略過

  for (const signalIndex of signalIndexes) {
    if (signalIndex < busyUntil || signalIndex > lastIndex) continue;

    const entryIndex = signalIndex + 1;
    // 訊號在最後一天：明天才會買
    if (entryIndex > lastIndex) {
      trades.push({
        code,
        name,
        signalDate: bars.dates[signalIndex],
        entryDate: null,
        entryPrice: round2(bars.closes[signalIndex]),
        status: 'PENDING',
        exitDate: null,
        exitPrice: null,
        lastPrice: round2(lastPrice),
        grossReturnPercent: 0,
        returnPercent: 0,
      });
      break;
    }

    const entryPrice = bars.opens[entryIndex];
    const stopPrice = entryPrice * (1 - config.stopLossPercent / 100);
    const targetPrice = entryPrice * (1 + config.takeProfitPercent / 100);

    let status: TradeStatus = 'OPEN';
    let exitIndex = -1;
    let exitPrice: number | null = null;

    // 買進當天就開始檢查（開盤買進後盤中就可能碰到）
    for (let i = entryIndex; i <= lastIndex; i++) {
      const open = bars.opens[i];
      if (open <= stopPrice) {
        status = 'STOP_LOSS';
        exitPrice = open; // 跳空跌破，只能用開盤價賣
      } else if (bars.lows[i] <= stopPrice) {
        status = 'STOP_LOSS';
        exitPrice = stopPrice;
      } else if (open >= targetPrice) {
        status = 'TAKE_PROFIT';
        exitPrice = open; // 跳空大漲，用開盤價賣
      } else if (bars.highs[i] >= targetPrice) {
        status = 'TAKE_PROFIT';
        exitPrice = targetPrice;
      }
      if (exitPrice !== null) {
        exitIndex = i;
        break;
      }
    }

    const finalPrice = exitPrice ?? lastPrice;
    trades.push({
      code,
      name,
      signalDate: bars.dates[signalIndex],
      entryDate: bars.dates[entryIndex],
      entryPrice: round2(entryPrice),
      status,
      exitDate: exitIndex >= 0 ? bars.dates[exitIndex] : null,
      exitPrice: exitPrice === null ? null : round2(exitPrice),
      lastPrice: round2(lastPrice),
      grossReturnPercent: round2(((finalPrice - entryPrice) / entryPrice) * 100),
      returnPercent: round2(netReturnPercent(entryPrice, finalPrice, config)),
    });

    // 出場當天之後的訊號才能再進場；持有中就不再進場
    busyUntil = exitIndex >= 0 ? exitIndex : lastIndex + 1;
  }

  return trades;
}

/** 獲利總結（報酬用「每筆投入相同金額」的方式加總，不含待進場） */
export function summarizeTrades(all: TradeRecord[]): BacktestSummary {
  const trades = all.filter((t) => t.status !== 'PENDING');
  const closed = trades.filter((t) => t.status !== 'OPEN');
  const open = trades.filter((t) => t.status === 'OPEN');
  const takeProfitCount = closed.filter((t) => t.status === 'TAKE_PROFIT').length;
  const sum = (list: TradeRecord[], pick: (t: TradeRecord) => number) =>
    round2(list.reduce((acc, t) => acc + pick(t), 0));
  const total = sum(trades, (t) => t.returnPercent);

  return {
    totalTrades: trades.length,
    pendingCount: all.length - trades.length,
    takeProfitCount,
    stopLossCount: closed.length - takeProfitCount,
    openCount: open.length,
    winRate: closed.length > 0 ? round2((takeProfitCount / closed.length) * 100) : null,
    closedReturnPercent: sum(closed, (t) => t.returnPercent),
    openReturnPercent: sum(open, (t) => t.returnPercent),
    averageReturnPercent: trades.length > 0 ? round2(total / trades.length) : null,
    costPercent: round2(sum(trades, (t) => t.grossReturnPercent) - total),
  };
}
