/**
 * 三條件選股的計算（純函式）
 * 網頁和每日回測 scripts/build-trades.mjs 共用；Node 會直接執行這個檔，所以不要 import Angular
 */
import type { TradeSide } from '../models/backtest.model';
import type { PriceWarning, StockHistory, TripleSeries, TripleSignal } from '../models/triple-signal.model';

/** 電子相關產業別代碼（證交所分類）
 * 24 半導體、25 電腦及週邊設備、26 光電、27 通信網路、
 * 28 電子零組件、29 電子通路、30 資訊服務、31 其他電子
 */
export const ELECTRONICS_INDUSTRY_CODES = ['24', '25', '26', '27', '28', '29', '30', '31'];

/** 是否為個股：4 位數代號且不是 00 開頭（0050、0056 這類是 ETF） */
export function isCommonStock(code: string): boolean {
  return /^(?!00)\d{4}$/.test(code);
}

/** 三條件選股參數 */
export const TRIPLE_SIGNAL_CONFIG = {
  bbPeriod: 20,
  bbStdDev: 2,
  ma20Period: 20,
  ma20RisingDays: 1, // 均線上揚比較天數，想更嚴格可調成 3 或 5
  minVolumeLots: 500, // 最低成交量（張），設 0 關閉
};

/**
 * 比較還原股價時容許的誤差：Yahoo 的還原價每次抓會差千萬分之幾，剛好等於門檻的日子（例如 200 跌到 170，正好回落 15%）
 * 會時算時不算，後面的買賣就整串不同。剛好等於的固定當作：5% 以內算有、跌到出場價算有、「超過幾 %」不算
 */
export const TIE = 1e-5;

/** 進場濾網：收盤要靠近一年來的最高點（作多）或最低點（作空），幾 % 以內才算 */
export const YEAR_FILTER = { days: 240, nearPercent: { LONG: 5, SHORT: 10 } };

/** 回測期間；改期間只要改 years。多抓 1 年是為了算「近一年高點」，那一年不列入紀錄 */
export const HISTORY_PERIOD = { years: 5, warmupYears: 1, label: '近 5 年' };

/**
 * Yahoo 日 K 的查詢字串；時間取整天，同一天的網址才會相同、用得到快取
 * 收盤後換一個網址（多 1 秒），才不會拿到收盤前存下來的快取，把盤中的價格當成收盤價
 * @param earliest 至少要抓到這一天（毫秒）；沒給就只抓回測期間
 */
export function yahooHistoryQuery(now = Date.now(), earliest = Infinity): string {
  const day = 86_400;
  const end = Math.ceil(now / 1000 / day) * day;
  const rolling = end - Math.round((HISTORY_PERIOD.years + HISTORY_PERIOD.warmupYears) * 365.25) * day;
  const start = Math.min(rolling, Math.floor(earliest / 1000));
  const isClosed = taipeiNow(now - SETTLE_MS).time >= CLOSE_TIME;
  return `interval=1d&period1=${start}&period2=${end + (isClosed ? 1 : 0)}`;
}

/**
 * Yahoo 有時把今天列成兩列（日 K 一列、即時報價一列），那天就會被算兩次：合成一列（直接修改傳進來的物件）
 * 抓下來就要先做，後面都是一天一列在算
 */
export function mergeSameDay(res: any): any {
  const chart = res?.chart?.result?.[0];
  const bars = chart?.indicators?.quote?.[0];
  const times: number[] = chart?.timestamp ?? [];
  const at = times.length - 2;
  if (!bars?.close || at < 0 || taipeiDay(times[at]) !== taipeiDay(times[at + 1])) return res;
  const merge = (list: (number | null)[] | undefined, pick: (...values: number[]) => number) => {
    const values = (list?.slice(at) ?? []).filter((v): v is number => v !== null);
    list?.splice(at, 2, values.length ? pick(...values) : null);
  };
  const latest = (...values: number[]) => values.at(-1)!;
  merge(bars.open, (first) => first);
  merge(bars.high, Math.max);
  merge(bars.low, Math.min);
  merge(bars.close, latest);
  merge(bars.volume, Math.max);
  merge(chart.indicators.adjclose?.[0]?.adjclose, latest);
  times.splice(at + 1, 1);
  return res;
}

/**
 * 把 Yahoo 日 K 回應轉成股價陣列；格式不對或不足 30 天時回傳 null
 * @param closedDays Yahoo 多列的休市日（YYYY/MM/DD），不算交易日；找法在 scripts/official-quotes.mjs
 * @param listedOn 近一年多才上市櫃的，從這天開始算；之前是興櫃的價格，漲跌和成交量都不能直接比
 */
export function parseYahooChart(res: any, closedDays: string[] = [], listedOn = ''): StockHistory | null {
  const result = res?.chart?.result?.[0];
  const q = result?.indicators?.quote?.[0];
  const adjusted = result?.indicators?.adjclose?.[0]?.adjclose; // 還原股價（含息）
  if (!q?.close) return null;

  const bars = ((result.timestamp ?? []) as number[])
    .map((ts, i) => {
      const close: number | null = q.close[i];
      // 缺開高低價時用收盤價代替
      return {
        date: taipeiDay(ts),
        close: close as number,
        open: (q.open?.[i] ?? close) as number,
        high: (q.high?.[i] ?? close) as number,
        low: (q.low?.[i] ?? close) as number,
        volume: (q.volume?.[i] ?? 0) as number,
        hasOpen: q.open?.[i] > 0,
        rawVolume: (q.rawVolume?.[i] ?? q.volume?.[i] ?? 0) as number, // 這四個是 corporate-actions.ts 算好的
        priceRate: (q.priceRate?.[i] ?? 1) as number,
        shareCount: (q.shareCount?.[i] ?? 1) as number,
        refund: (q.refund?.[i] ?? 0) as number,
        adjust: close && adjusted?.[i] ? (adjusted[i] as number) / close : 1,
      };
    })
    .filter((b) => Number.isFinite(b.close) && !closedDays.includes(b.date) && b.date >= listedOn);
  if (bars.length < 30) return null;

  const last = bars[bars.length - 1];
  const prev = bars[bars.length - 2];
  const latestChange = Number((last.close - prev.close).toFixed(2));
  const firstDay = `${Number(last.date.slice(0, 4)) - HISTORY_PERIOD.years}${last.date.slice(4)}`;
  const daily = {
    closes: bars.map((b) => b.close),
    highs: bars.map((b) => b.high),
    lows: bars.map((b) => b.low),
    fullDates: bars.map((b) => b.date),
    volumes: bars.map((b) => b.volume),
    adjusts: calcAdjusts(bars.map((b) => b.close), bars.map((b) => b.adjust)),
  };
  const warningsAt = priceWarnings(daily);
  return {
    ...daily,
    opens: bars.map((b) => b.open),
    rawVolumes: bars.map((b) => b.rawVolume),
    priceRates: bars.map((b) => b.priceRate),
    shareCounts: bars.map((b) => b.shareCount),
    refunds: bars.map((b) => b.refund),
    dates: bars.map((b) => b.date.slice(5).split('/').map(Number).join('/')),
    warned: bars.map((_, i) => warningsAt(i).length > 0),
    volatility: calcVolatility(bars, daily.adjusts),
    startIndex: bars.findIndex((b) => b.date >= firstDay),
    latestClose: Number(last.close.toFixed(2)),
    latestChange,
    latestChangePercent: prev.close > 0 ? Number(((latestChange / prev.close) * 100).toFixed(2)) : 0,
    latestDate: last.date,
    lastTradeTime: result.meta?.regularMarketTime,
    isOpenMissing: !last.hasOpen,
  };
}

/**
 * 還原係數：除了配息，也把「超過漲跌幅限制」的跳空抹平
 * （減資、分割等 Yahoo 沒還原的情況），否則會被當成大賺或大賠。剛上市前幾天沒有漲跌幅限制，不處理
 */
function calcAdjusts(closes: number[], adjusts: number[]): number[] {
  const result = [...adjusts];
  let factor = 1;
  for (let i = closes.length - 1; i >= 0; i--) {
    result[i] *= factor;
    if (i < 10) continue;
    const change = (closes[i] * adjusts[i]) / (closes[i - 1] * adjusts[i - 1]);
    if (Math.abs(change - 1) > 0.115) factor *= change;
  }
  return result;
}

/** 波動度：14 日平均震幅（ATR）÷ 收盤價，單位 %；前 13 天為 NaN */
function calcVolatility(
  bars: { high: number; low: number; open: number; close: number }[],
  adjusts: number[],
): number[] {
  const ranges = bars.map((b, i) => {
    const high = Math.max(b.high, b.open, b.close) * adjusts[i];
    const low = Math.min(b.low, b.open, b.close) * adjusts[i];
    if (i === 0) return high - low;
    const prev = bars[i - 1].close * adjusts[i - 1];
    return Math.max(high - low, Math.abs(high - prev), Math.abs(low - prev));
  });
  return calcSMA(ranges, 14).map((atr, i) => (atr / (bars[i].close * adjusts[i])) * 100);
}

/** 時間戳（秒）→ 台灣日期 YYYY/MM/DD；人在國外打開網頁，日期也不會差一天 */
export function taipeiDay(seconds: number): string {
  return new Date((seconds + 8 * 3600) * 1000).toISOString().slice(0, 10).replaceAll('-', '/');
}

const CLOSE_TIME = '13:30';
/** 收盤後多久，Yahoo 的收盤價才會到 */
const SETTLE_MS = 30 * 60 * 1000;

/** 台灣現在的日期（YYYY/MM/DD）和時間（HH:MM） */
function taipeiNow(now: number): { date: string; time: string } {
  const taipei = new Date(now + 8 * 3600_000).toISOString(); // 加 8 小時後讀 UTC，就是台灣時間
  return { date: taipei.slice(0, 10).replaceAll('-', '/'), time: taipei.slice(11, 16) };
}

/** 這個日期（YYYY/MM/DD）是不是今天、而且還沒收盤 */
export function isTradingNow(date: string | undefined, now = Date.now()): boolean {
  const taipei = taipeiNow(now);
  return date === taipei.date && taipei.time < CLOSE_TIME;
}

/**
 * 最後一天的價格還不能當收盤價：還沒收盤，或剛收盤、Yahoo 還沒更新好
 * 最後一筆成交在收盤前的，可能是還沒更新，也可能真的沒有人買賣，分不出來，所以再多等半小時
 */
export function isUnsettled({ fullDates, lastTradeTime }: Pick<StockHistory, 'fullDates' | 'lastTradeTime'>, now = Date.now()): boolean {
  const date = fullDates.at(-1);
  const isEarlyTrade = !!lastTradeTime && isTradingNow(date, lastTradeTime * 1000);
  return isTradingNow(date, now - SETTLE_MS * (isEarlyTrade ? 2 : 1));
}

/**
 * 最後一根 K 棒還不能用的先不看：盤中、剛收盤的還會變；沒有成交量、價格照抄前一天的，是 Yahoo 還沒更新好
 * 但本來就常常沒有成交的股票（冷門、停止交易），那天真的沒有人買賣，照樣算
 */
export function finishedBars(history: StockHistory): StockHistory {
  const { closes, volumes, fullDates } = history;
  const isUsuallyTraded = volumes.slice(-21, -1).every((v) => v > 0);
  const isCopied = isUsuallyTraded && !volumes.at(-1) && closes.at(-1) === closes.at(-2);
  if (!isCopied && !history.isUnfinished && !isUnsettled(history)) return history;
  const lists = Object.fromEntries(Object.entries(history).map(([key, value]) => [key, Array.isArray(value) ? value.slice(0, -1) : value])) as unknown as StockHistory;
  return { ...lists, latestDate: fullDates.at(-2), unfinishedDate: fullDates.at(-1), isUnfinished: false, isOpenMissing: false };
}

/** 股價警訊的數字；台股雷達和操作單共用，附近的數字成績差不多，不用再微調 */
export const PRICE_WARNING = {
  maDays: 60, // 季線
  farPercent: 50, // 漲太多：收盤比季線高幾 % 以上
  days: 10, // 下面兩種發生後，幾個交易日內（含當天）都算
  /** 爆量見頂：量突然暴增、盤中創新高，收盤卻掉到當天的下半部，代表有人趁高點大量賣出 */
  climax: {
    volumeTimes: 4, // 成交量超過前 20 天平均的幾倍
    highDays: 60, // 盤中創幾個交易日的新高
    closePosition: 0.5, // 收盤在當天高低點之間的位置，低於這個比例算收在下半部
  },
  /** 爆量長黑：一天大跌又爆量，代表有人急著賣 */
  plunge: {
    dropPercent: 5, // 一天跌超過幾 %
    volumeTimes: 2, // 成交量超過前 20 天平均的幾倍
  },
};

/**
 * 每天往回看，最近 20 個有成交的日子的平均成交量
 * 減資、分割前會停止交易一週以上，那幾天的量是 0，算進去會把平均拉低，恢復交易後就誤判成爆量
 */
function averageVolumes(volumes: number[]): number[] {
  const recent: number[] = [];
  return volumes.map((volume) => {
    if (volume > 0) recent.push(volume);
    if (recent.length > 20) recent.shift();
    return recent.reduce((sum, v) => sum + v, 0) / recent.length;
  });
}

/** 每天往回看，最近一次發生是哪一天（index）；從來沒有是 -Infinity */
function lastHit(length: number, isHit: (i: number) => boolean): number[] {
  let last = -Infinity;
  return Array.from({ length }, (_, i) => {
    if (isHit(i)) last = i;
    return last;
  });
}

/** 回傳「第 i 天有哪些股價警訊」的函式；股價都用還原後的，除息不會被當成大跌 */
export function priceWarnings(
  history: Pick<StockHistory, 'closes' | 'highs' | 'lows' | 'volumes' | 'adjusts' | 'fullDates'>,
): (i: number) => PriceWarning[] {
  const { closes, highs, lows, volumes, adjusts, fullDates } = history;
  const { maDays, farPercent, days, climax, plunge } = PRICE_WARNING;
  const prices = closes.map((c, i) => c * adjusts[i]);
  const average = calcSMA(prices, maDays);
  const averageVolume = averageVolumes(volumes);
  const isHuge = (i: number, times: number) => volumes[i] > averageVolume[i - 1] * times;

  const tops = closes.map((c, i) => Math.max(highs[i], c) * adjusts[i]);
  const highest = rollingMax(tops, climax.highDays - 1); // 含今天共 highDays 天
  /** 剛好在正中間不算下半部；換算過的股價有很小的誤差，要多留一點（TIE） */
  const isLowerHalf = (i: number) => {
    const low = Math.min(lows[i], closes[i]);
    return closes[i] - low < (Math.max(highs[i], closes[i]) - low) * climax.closePosition - closes[i] * TIE;
  };
  const climaxDay = lastHit(closes.length, (i) => i >= climax.highDays && isHuge(i, climax.volumeTimes) && tops[i] >= highest[i] * (1 - TIE) && isLowerHalf(i));
  const plungeDay = lastHit(closes.length, (i) => i > 20 && isHuge(i, plunge.volumeTimes) && (prices[i] / prices[i - 1] - 1) * 100 < -plunge.dropPercent - TIE * 100);

  return (i) => {
    const warnings: PriceWarning[] = [];
    const far = (prices[i] / average[i] - 1) * 100;
    if (far > farPercent) warnings.push({ type: 'FAR', percent: Number(far.toFixed(1)) });
    if (i - climaxDay[i] < days) warnings.push({ type: 'CLIMAX', date: fullDates[climaxDay[i]] });
    if (i - plungeDay[i] < days) warnings.push({ type: 'PLUNGE', date: fullDates[plungeDay[i]] });
    return warnings;
  };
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

/** 今天和前 days 天之中的最大值 */
export function rollingMax(values: number[], days: number): number[] {
  return values.map((_, i) => {
    let max = -Infinity;
    for (let j = Math.max(0, i - days); j <= i; j++) if (values[j] > max) max = values[j];
    return max;
  });
}

/**
 * 三條件選股：MACD 翻正 + 布林開口 + 站上上揚月線，再加上「靠近一年高點」的濾網
 * @param closes 收盤價
 * @param weightedCloses 加權收盤價 (H + L + 2C) / 4，MACD 用這個算（同 XQ 內建 MACD）
 * @param volumeShares 當日成交量（股）
 * @param adjustedCloses 還原收盤價，用來找一年高低點；沒給就用收盤價
 */
export function calcTripleSignal(
  closes: number[],
  weightedCloses: number[],
  volumeShares: number,
  adjustedCloses: number[] = closes,
): TripleSignal | null {
  const series = calcTripleSeries(closes, weightedCloses, adjustedCloses);
  return series && tripleSignalAt(series, closes, closes.length - 1, volumeShares);
}

/** 一次算好整段指標，回測時不用每天重算 */
function calcTripleSeries(
  closes: number[],
  weightedCloses: number[],
  adjustedCloses: number[],
): TripleSeries | null {
  const cfg = TRIPLE_SIGNAL_CONFIG;
  const wMacd = calcMACD(weightedCloses);
  if (!wMacd) return null;
  return {
    osc: wMacd.osc,
    bb: calcBollinger(closes, cfg.bbPeriod, cfg.bbStdDev),
    ma: calcSMA(closes, cfg.ma20Period),
    adjustedCloses,
    yearHigh: rollingMax(adjustedCloses, YEAR_FILTER.days),
    yearLow: rollingMax(adjustedCloses.map((c) => -c), YEAR_FILTER.days).map((c) => -c),
  };
}

/** 第 i 天的三條件結果；到那天為止資料不足時回傳 null */
function tripleSignalAt(
  { osc, bb, ma, adjustedCloses, yearHigh, yearLow }: TripleSeries,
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
  const isMacdTurnNegative = wOsc < 0 && wOscPrev >= 0; // 作空

  // 條件二：布林通道往兩邊張開（帶寬變大 + 上軌上、下軌下）
  const width = (d: number) => (bb.upper[d] - bb.lower[d]) / bb.middle[d];
  const bbWidth = width(i);
  const bbWidthPrev = width(i - 1);
  const isBollingerExpanding =
    bbWidth > bbWidthPrev && bb.upper[i] > bb.upper[i - 1] && bb.lower[i] < bb.lower[i - 1];

  // 條件三：收盤站上 20 日線，且 20 日線向上
  const ma20 = ma[i];
  const ma20Prev = ma[i - cfg.ma20RisingDays];
  const isAboveRisingMa20 = closes[i] > ma20 * (1 + TIE) && ma20 > ma20Prev * (1 + TIE);
  const isBelowFallingMa20 = closes[i] < ma20 && ma20 < ma20Prev; // 作空

  // 進場濾網：靠近一年高點（作多）或低點（作空）
  const fromYearHigh = (1 - adjustedCloses[i] / yearHigh[i]) * 100;
  const fromYearLow = (adjustedCloses[i] / yearLow[i] - 1) * 100;
  const isNearYearHigh = fromYearHigh < YEAR_FILTER.nearPercent.LONG + TIE * 100;
  const isNearYearLow = fromYearLow < YEAR_FILTER.nearPercent.SHORT + TIE * 100;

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
    fromYearHigh: Number(fromYearHigh.toFixed(1)),
    fromYearLow: Number(fromYearLow.toFixed(1)),
    isNearYearHigh,
    isNearYearLow,
    isAllMet: isMacdTurnPositive && isBollingerExpanding && isAboveRisingMa20 && isVolumeEnough && isNearYearHigh,
    isMacdTurnNegative,
    isBelowFallingMa20,
    isAllMetShort: isMacdTurnNegative && isBollingerExpanding && isBelowFallingMa20 && isVolumeEnough && isNearYearLow,
  };
}

/** 找出期間內每一天是否符合三條件與濾網（作多或作空），回傳符合的 index */
export function findTripleSignalIndexes(history: StockHistory, side: TradeSide = 'LONG'): number[] {
  const key = side === 'SHORT' ? 'isAllMetShort' : 'isAllMet';
  const { closes, highs, lows, volumes, rawVolumes = volumes, adjusts, startIndex } = history;
  const weighted = closes.map((c, i) => (highs[i] + lows[i] + 2 * c) / 4);
  const series = calcTripleSeries(closes, weighted, closes.map((c, i) => c * adjusts[i]));
  if (!series) return [];
  // 第 i 天的指標只用到那天以前的資料，跟當天實際看到的一樣，不會偷看未來
  return closes
    .map((_, i) => i)
    .filter((i) => i >= startIndex && tripleSignalAt(series, closes, i, rawVolumes[i] ?? 0)?.[key]);
}
