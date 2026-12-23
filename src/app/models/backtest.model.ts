/** LONG 作多（先買後賣）、SHORT 作空（先融券賣出、再買回） */
export type TradeSide = 'LONG' | 'SHORT';

/**
 * PENDING 待進場（隔天開盤買）、OPEN 持有中、WAITING 收盤已跌破出場價（等收紅那天再賣）、
 * EXITING 隔天開盤賣、PROFIT 已出場且賺錢、LOSS 已出場且賠錢
 */
export type TradeStatus = 'PENDING' | 'OPEN' | 'WAITING' | 'EXITING' | 'PROFIT' | 'LOSS';

/** STOP 停損、TRAILING 從最好的收盤價回落（移動停利） */
export type ExitReason = 'STOP' | 'TRAILING';

export interface BacktestConfig {
  entryOnClose: boolean; // true＝訊號隔天收盤價進場；false＝隔天開盤價
  stopLossPercent: number; // 停損：比進場價差幾 %
  trailingPercent: number; // 移動停利：從進場後最好的收盤價回落幾 %
  warningTightenPercent: number; // 有股價警訊時，回落幅度少幾個百分點
  exitOnClose: boolean; // true＝收盤才判斷、隔天開盤出場；false＝盤中碰到就出場
  exitWaitDays: number; // 收盤跌破後先等收紅（收盤高於開盤），隔天開盤才賣；最多等幾個交易日，0＝不等
  feePercent: number; // 手續費 %（買、賣各收一次）
  taxPercent: number; // 證交稅 %（賣出時收）
  borrowFeePercent: number; // 融券手續費 %（放空時收一次，作多為 0）
  slippagePercent: number; // 滑價 %：實際成交價比預期差一點（買、賣各算一次）
}

/** 回測需要的日 K 資料（陣列長度要一樣，日期格式 YYYY/MM/DD） */
export interface DailyBars {
  dates: string[];
  opens: number[];
  closes: number[];
  highs: number[];
  lows: number[];
  adjusts?: number[]; // 還原係數（還原價 ÷ 原始價），讓報酬含股利；沒有就當作 1
  volatility?: number[]; // 波動度 %
  warned?: boolean[]; // 每天有沒有股價警訊
  isUnfinished?: boolean; // 最後一天還在盤中：收盤才要買的，先當作還沒買
}

/** 一筆交易（入選紀錄的一列）；價格都是當天實際看到的價格，報酬含股利 */
export interface TradeRecord {
  code: string;
  name: string;
  side: TradeSide;
  signalDate: string; // 入選日期（訊號出現那天）
  volatility: number | null; // 入選當天的波動度 %，決定優先順序與建議比重
  entryDate: string | null; // 進場日期（隔天）；待進場時為 null
  entryPrice: number; // 進場價（作多是隔天收盤，作空是隔天開盤）；待進場時為訊號日收盤價，只供參考
  status: TradeStatus;
  stopPrice: number | null; // 持有中的出場價：收盤跌破（作空是漲破）就出場
  exitReason: ExitReason | null;
  isWarned?: boolean; // 持有中才有：現在有股價警訊，出場價已經縮緊
  waitedDays?: number; // 只有 WAITING 才有：已經等了幾個交易日，跌破當天是 0
  exitDate: string | null;
  exitPrice: number | null;
  lastPrice: number; // 最新收盤價（持有中用來算報酬）
  returnPercent: number; // 扣成本後報酬 %
}

export interface BacktestSummary {
  totalTrades: number; // 已進場的筆數（不含待進場）
  pendingCount: number;
  profitCount: number;
  lossCount: number;
  openCount: number;
  winRate: number | null; // 已出場中賺錢的比例 %
  averageWinPercent: number | null; // 賺錢的交易平均賺幾 %（扣成本）
  averageLossPercent: number | null; // 賠錢的交易平均賠幾 %（扣成本，負數）
  averageReturnPercent: number | null; // 全部交易的平均報酬 %（扣成本）
}
