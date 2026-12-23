/**
 * 三條件選股的計算（純函式）
 * 網頁和每日回測 scripts/build-trades.mjs 共用；Node 會直接執行這個檔，所以不要 import Angular
 */

/** 電子相關產業別代碼（證交所分類）
 * 24 半導體、25 電腦及週邊設備、26 光電、27 通信網路、
 * 28 電子零組件、29 電子通路、30 資訊服務、31 其他電子
 */
export const ELECTRONICS_INDUSTRY_CODES = ['24', '25', '26', '27', '28', '29', '30', '31'];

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

/** 三條件選股參數 */
export const TRIPLE_SIGNAL_CONFIG = {
  bbPeriod: 20,
  bbStdDev: 2,
  ma20Period: 20,
  ma20RisingDays: 1, // 均線上揚比較天數，想更嚴格可調成 3 或 5
  minVolumeLots: 500, // 最低成交量（張），設 0 關閉
};

/** 抓取股價與回測的期間；改期間只要改這裡（range 用 Yahoo 的格式，例如 6mo、1y、2y、5y） */
export const HISTORY_PERIOD = { range: '2y', label: '近 2 年' };

/** 三條件會用到的整段指標；第 i 筆只用到第 i 天以前的資料 */
interface TripleSeries {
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

/** 把 Yahoo 日 K 回應轉成股價陣列；格式不對或不足 30 天時回傳 null */
export function parseYahooChart(res: any): StockHistory | null {
  const result = res?.chart?.result?.[0];
  const q = result?.indicators?.quote?.[0];
  if (!q?.close) return null;

  const bars = ((result.timestamp ?? []) as number[])
    .map((ts, i) => {
      const close: number | null = q.close[i];
      // 缺開高低價時用收盤價代替
      return {
        date: new Date(ts * 1000),
        close: close as number,
        open: (q.open?.[i] ?? close) as number,
        high: (q.high?.[i] ?? close) as number,
        low: (q.low?.[i] ?? close) as number,
        volume: (q.volume?.[i] ?? 0) as number,
      };
    })
    .filter((b) => Number.isFinite(b.close));
  if (bars.length < 30) return null;

  const last = bars[bars.length - 1];
  const prev = bars[bars.length - 2];
  const latestChange = Number((last.close - prev.close).toFixed(2));
  return {
    closes: bars.map((b) => b.close),
    opens: bars.map((b) => b.open),
    highs: bars.map((b) => b.high),
    lows: bars.map((b) => b.low),
    dates: bars.map((b) => `${b.date.getMonth() + 1}/${b.date.getDate()}`),
    fullDates: bars.map((b) => formatFullDate(b.date)),
    volumes: bars.map((b) => b.volume),
    latestClose: Number(last.close.toFixed(2)),
    latestChange,
    latestChangePercent: prev.close > 0 ? Number(((latestChange / prev.close) * 100).toFixed(2)) : 0,
    latestDate: formatFullDate(last.date),
  };
}

/** Date → YYYY/MM/DD */
function formatFullDate(d: Date): string {
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * 計算 EMA (指數平滑移動平均)
 */
export function calcEMA(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const ema = [values[0]];
  for (let i = 1; i < values.length; i++) {
    ema.push(values[i] * k + ema[i - 1] * (1 - k));
  }
  return ema;
}

/**
 * 計算 MACD (快線 DIF, 慢線 MACD, 柱狀圖 OSC)
 */
export function calcMACD(closes: number[], fast: number = 12, slow: number = 26, signalPeriod: number = 9): {
  dif: number[];
  macd: number[];
  osc: number[];
} | null {
  if (closes.length < slow + signalPeriod) return null;

  const emaFast = calcEMA(closes, fast);
  const emaSlow = calcEMA(closes, slow);

  const dif: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    dif.push(Number((emaFast[i] - emaSlow[i]).toFixed(3)));
  }

  // DIF 從 slow-1 筆開始有意義
  const difValidSlice = dif.slice(slow - 1);
  const macdValid = calcEMA(difValidSlice, signalPeriod);

  // 前面補空值以對齊長度
  const macdFull: number[] = new Array(slow - 1).fill(0).concat(macdValid.map(v => Number(v.toFixed(3))));
  const oscFull: number[] = [];

  for (let i = 0; i < closes.length; i++) {
    if (i < slow - 1) {
      oscFull.push(0);
    } else {
      oscFull.push(Number((dif[i] - macdFull[i]).toFixed(3)));
    }
  }

  return {
    dif,
    macd: macdFull,
    osc: oscFull
  };
}

/** 計算簡單移動平均，前 period-1 筆為 NaN */
export function calcSMA(values: number[], period: number): number[] {
  return values.map((_, i) => {
    if (i < period - 1) return NaN;
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += values[j];
    return sum / period;
  });
}

/** 計算布林通道（用母體標準差） */
export function calcBollinger(values: number[], period = 20, k = 2): { upper: number[]; middle: number[]; lower: number[] } {
  const middle = calcSMA(values, period);
  const upper: number[] = [];
  const lower: number[] = [];
  values.forEach((_, i) => {
    if (i < period - 1) {
      upper.push(NaN);
      lower.push(NaN);
      return;
    }
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) sq += (values[j] - middle[i]) ** 2;
    const sd = Math.sqrt(sq / period);
    upper.push(middle[i] + k * sd);
    lower.push(middle[i] - k * sd);
  });
  return { upper, middle, lower };
}

/**
 * 三條件選股：MACD 翻正 + 布林開口 + 站上上揚月線
 * @param closes 收盤價
 * @param weightedCloses 加權收盤價 (H + L + 2C) / 4，MACD 用這個算（同 XQ 內建 MACD）
 * @param volumeShares 當日成交量（股）
 */
export function calcTripleSignal(closes: number[], weightedCloses: number[], volumeShares: number): TripleSignal | null {
  const series = calcTripleSeries(closes, weightedCloses);
  return series && tripleSignalAt(series, closes, closes.length - 1, volumeShares);
}

/** 一次算好整段指標，回測時不用每天重算 */
function calcTripleSeries(closes: number[], weightedCloses: number[]): TripleSeries | null {
  const cfg = TRIPLE_SIGNAL_CONFIG;
  const wMacd = calcMACD(weightedCloses);
  if (!wMacd) return null;
  return {
    osc: wMacd.osc,
    bb: calcBollinger(closes, cfg.bbPeriod, cfg.bbStdDev),
    ma: calcSMA(closes, cfg.ma20Period),
  };
}

/** 第 i 天的三條件結果；到那天為止資料不足時回傳 null */
function tripleSignalAt(
  { osc, bb, ma }: TripleSeries,
  closes: number[],
  i: number,
  volumeShares: number,
): TripleSignal | null {
  const cfg = TRIPLE_SIGNAL_CONFIG;
  // MACD(12,26,9) 至少要 35 天
  if (i + 1 < Math.max(35, cfg.bbPeriod + 1, cfg.ma20Period + cfg.ma20RisingDays + 1)) return null;

  // 條件一：MACD 柱狀體由負轉正（今天 > 0、昨天 <= 0）
  const wOsc = osc[i];
  const wOscPrev = osc[i - 1];
  const isMacdTurnPositive = wOsc > 0 && wOscPrev <= 0;

  // 條件二：布林通道往兩邊張開（帶寬變大 + 上軌上、下軌下）
  const width = (d: number) => (bb.upper[d] - bb.lower[d]) / bb.middle[d];
  const bbWidth = width(i);
  const bbWidthPrev = width(i - 1);
  const isBollingerExpanding =
    bbWidth > bbWidthPrev && bb.upper[i] > bb.upper[i - 1] && bb.lower[i] < bb.lower[i - 1];

  // 條件三：收盤站上 20 日線，且 20 日線向上
  const ma20 = ma[i];
  const ma20Prev = ma[i - cfg.ma20RisingDays];
  const isAboveRisingMa20 = closes[i] > ma20 && ma20 > ma20Prev;

  // 成交量門檻（1 張 = 1000 股）
  const volumeLots = Math.floor(volumeShares / 1000);
  const isVolumeEnough = cfg.minVolumeLots <= 0 || volumeLots >= cfg.minVolumeLots;

  const r2 = (v: number) => Number(v.toFixed(2));
  return {
    wOsc: Number(wOsc.toFixed(3)),
    wOscPrev: Number(wOscPrev.toFixed(3)),
    isMacdTurnPositive,
    bbUpper: r2(bb.upper[i]),
    bbMiddle: r2(bb.middle[i]),
    bbLower: r2(bb.lower[i]),
    bbWidth: r2(bbWidth * 100),
    bbWidthPrev: r2(bbWidthPrev * 100),
    isBollingerExpanding,
    ma20: r2(ma20),
    ma20Prev: r2(ma20Prev),
    isAboveRisingMa20,
    volumeLots,
    isVolumeEnough,
    isAllMet: isMacdTurnPositive && isBollingerExpanding && isAboveRisingMa20 && isVolumeEnough,
  };
}

/** 找出歷史中每一天是否符合三條件，回傳符合的 index */
export function findTripleSignalIndexes(history: StockHistory): number[] {
  const { closes, highs, lows, volumes } = history;
  const weighted = closes.map((c, i) => (highs[i] + lows[i] + 2 * c) / 4);
  const series = calcTripleSeries(closes, weighted);
  if (!series) return [];
  // 第 i 天的指標只用到那天以前的資料，跟當天實際看到的一樣，不會偷看未來
  return closes
    .map((_, i) => i)
    .filter((i) => tripleSignalAt(series, closes, i, volumes[i] ?? 0)?.isAllMet);
}
