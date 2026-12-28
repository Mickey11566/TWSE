import type { ActionDates } from './corporate-action.model';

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
  // 進場濾網：收盤離近一年最高（低）收盤價幾 %，用還原股價算
  fromYearHigh: number; // 低於最高點幾 %，0 = 正在最高點
  fromYearLow: number; // 高於最低點幾 %，0 = 正在最低點
  isNearYearHigh: boolean;
  isNearYearLow: boolean;
  // 全部成立（作多）
  isAllMet: boolean;
  // 作空：條件一、三反過來，改看近一年低點；布林開口與成交量相同
  isMacdTurnNegative: boolean;
  isBelowFallingMa20: boolean;
  isAllMetShort: boolean;
}

/** 三條件會用到的整段指標；第 i 筆只用到第 i 天以前的資料 */
export interface TripleSeries {
  osc: number[];
  bb: { upper: number[]; middle: number[]; lower: number[] };
  ma: number[];
  adjustedCloses: number[];
  yearHigh: number[];
  yearLow: number[];
}

/** 股價警訊：FAR 比季線高太多、CLIMAX 爆量見頂、PLUNGE 爆量長黑 */
export interface PriceWarning {
  type: 'FAR' | 'CLIMAX' | 'PLUNGE';
  percent?: number; // FAR：比季線高幾 %
  date?: string; // CLIMAX、PLUNGE 發生的日期
}

export interface StockHistory {
  closes: number[];
  opens: number[];
  highs: number[];
  lows: number[];
  dates: string[];
  fullDates: string[]; // YYYY/MM/DD，回測用
  volumes: number[]; // 每日成交量（股）；以前的會因為後來的配股、減資換算成現在的股數，前後才能比
  rawVolumes?: number[]; // 當時實際的成交股數，和張數門檻、法人買賣超比時用這個
  priceRates?: number[]; // 當時的股價乘上這個，就是 closes 的水準（後來配股、減資、現金增資的影響）
  shareCounts?: number[]; // 那天的 1 股是現在的幾股（配股、減資、分割；不含現金增資）
  refunds?: number[]; // 那天以後減資退還的現金，換成現在每股幾元；平常是 0
  adjusts: number[]; // 還原係數（還原價 ÷ 原始價），含配息並抹平減資等異常跳空
  volatility: number[]; // 波動度：14 日平均震幅（ATR）÷ 收盤價，單位 %
  warned?: boolean[]; // 每天有沒有股價警訊（漲太多、爆量見頂、爆量長黑），有的話停利縮緊
  isUnfinished?: boolean; // 最後一天還在盤中，或剛收盤、價格還沒到齊（只有網頁即時重算會遇到）
  unfinishedDate?: string; // 還沒收盤、先拿掉不看的那一天
  isUnverified?: boolean; // 官方的收盤價或除權息讀不到，只有 Yahoo 的股價，沒有核對過
  isOpenMissing?: boolean; // 最新一天沒有開盤價，看不出有沒有收紅
  actions?: ActionDates; // 配股、減資、除權息的日子
  lastTradeTime?: number; // 最後一筆成交的時間（秒）；收盤價到了的話會在 13:30 以後
  startIndex: number; // 從這天開始才列入紀錄，之前的只拿來算指標
  latestClose?: number;
  latestChange?: number;
  latestChangePercent?: number;
  latestDate?: string;
}
