import type { TradeRecord } from './backtest.model';
import type { StrategyCompareData } from './portfolio.model';
import type { TripleSignal } from './triple-signal.model';

export type SignalRating = 'DOUBLE_GOLD' | 'RSI_GOLD' | 'MACD_GOLD' | 'NEUTRAL' | 'DEATH_CROSS';

export interface TechnicalIndicators {
  code: string;
  name: string;
  market: string;
  price: number;
  change: number;
  changePercent: number;
  volume: number;
  open: number;
  high: number;
  low: number;
  previousClose: number;

  // 歷史收盤數據 (最近 30 交易日)
  historyCloses: number[];
  historyDates: string[];

  // RSI 指標 (標準 6 日 / 12 日)
  rsi6: number;
  rsi12: number;
  rsi6Prev: number;
  rsi12Prev: number;
  isRsiGoldenCross: boolean; // RSI(6) 由下往上突破 RSI(12) 或短線持續強勢多頭排列
  rsi6History: number[];
  rsi12History: number[];

  // MACD 指標 (EMA12, EMA26, Signal 9)
  dif: number;         // 快線 DIF (EMA12 - EMA26)
  macd: number;        // 慢線 MACD/DEM (DIF 的 9 日 EMA)
  osc: number;         // 柱狀體 OSC (DIF - MACD)
  difPrev: number;
  macdPrev: number;
  oscPrev: number;
  isMacdGoldenCross: boolean; // DIF 向上突破 MACD，OSC 由負翻正或持續擴大
  difHistory: number[];
  macdHistory: number[];
  oscHistory: number[];

  // 5日均線 (MA5) 與 乖離率 (BIAS)
  ma5: number;
  ma5Bias: number;         // 乖離率百分比 (e.g. +2.34 代表 +2.34%)
  isWithinMa5Bias: boolean; // 是否未偏離 MA5 超過 5% (|ma5Bias| <= 5.0)

  // 雙黃金交叉綜合評級
  isDoubleGoldenCross: boolean; // RSI 與 MACD 同步黃金交叉向上
  signalRating: SignalRating;
  signalReason: string;

  // 三條件選股：動能(MACD 翻正) + 波動(布林開口) + 趨勢(站上上揚月線)
  triple: TripleSignal;

  isFavorite: boolean;
  dataDate?: string;
  analyzedAt: Date;
}

export interface ScanProgress {
  scanned: number;
  total: number;
  percent: number;
  currentStock?: string;
  doubleGoldCount: number;
  rsiGoldCount: number;
  macdGoldCount: number;
  tripleCount: number;
  tripleShortCount: number;
  failedCount: number; // 抓不到股價或資料不足，未列入分析
  isCompleted: boolean;
}

export type ScanScope = 'HOT_50' | 'HOT_100' | 'TOP_300' | 'ALL_MARKET' | 'WATCHLIST';

/** 每日排程算好的回測結果（scripts/build-trades.mjs 產生） */
export interface DailyTrades {
  generatedAt: string; // ISO 時間
  dataDate: string; // 股價到哪一天，YYYY/MM/DD
  total: number; // 回測檔數
  failed: number; // 抓不到股價的檔數
  trades: TradeRecord[];
  noShortSelling?: string[]; // 今天不能融券的股票代號；抓不到時沒有
  compare?: StrategyCompareData; // 策略對照；舊檔或計算失敗時沒有
}
