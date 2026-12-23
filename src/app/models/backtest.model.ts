export type TradeStatus = 'PENDING' | 'OPEN' | 'TAKE_PROFIT' | 'STOP_LOSS';

export interface BacktestConfig {
  stopLossPercent: number; // 停損 %
  takeProfitPercent: number; // 停利 %
  feePercent: number; // 手續費 %（買、賣各收一次）
  taxPercent: number; // 證交稅 %（賣出時收）
}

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
