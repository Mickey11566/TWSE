/** 三條件選股的各項結果（XQ 日線選股腳本邏輯） */
export interface TripleSignal {
  // 條件一：MACD(12,26,9) 柱狀體今天 > 0、昨天 <= 0（用加權收盤價計算）
  wOsc: number;
  wOscPrev: number;
  isMacdTurnPositive: boolean;
  // 條件二：布林(20, 2) 帶寬變大，且上軌往上、下軌往下
  bbUpper: number;
  bbMiddle: number;
  bbLower: number;
  bbWidth: number; // (上軌 - 下軌) / 中軌，單位 %
  bbWidthPrev: number;
  isBollingerExpanding: boolean;
  // 條件三：收盤 > MA20，且 MA20 比 N 天前高
  ma20: number;
  ma20Prev: number; // N 天前的 MA20
  isAboveRisingMa20: boolean;
  // 成交量門檻（張）
  volumeLots: number;
  isVolumeEnough: boolean;
  // 全部成立
  isAllMet: boolean;
}

/** 三條件會用到的整段指標；第 i 筆只用到第 i 天以前的資料 */
export interface TripleSeries {
  osc: number[];
  bb: { upper: number[]; middle: number[]; lower: number[] };
  ma: number[];
}

export interface StockHistory {
  closes: number[];
  opens: number[];
  highs: number[];
  lows: number[];
  dates: string[];
  fullDates: string[]; // YYYY/MM/DD，回測用
  volumes: number[]; // 每日成交量（股）
  latestClose?: number;
  latestChange?: number;
  latestChangePercent?: number;
  latestDate?: string;
}
