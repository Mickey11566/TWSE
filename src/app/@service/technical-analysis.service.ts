import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';
import { TwseDailyQuote, TwseService } from './twse.service';
import { runBacktest, TradeRecord } from './backtest';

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

export interface StockHistory {
  closes: number[];
  opens: number[];
  highs: number[];
  lows: number[];
  dates: string[];
  fullDates: string[]; // YYYY/MM/DD，回測用
  volumes: number[]; // 每日成交量（股）
  isFallback?: boolean; // true = 備援假資料，不能拿來回測
  latestClose?: number;
  latestChange?: number;
  latestChangePercent?: number;
  latestDate?: string;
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
  isCompleted: boolean;
}

export type ScanScope = 'HOT_50' | 'HOT_100' | 'TOP_300' | 'ALL_MARKET' | 'WATCHLIST';

// v2：改成隔天開盤買進、扣成本，舊版紀錄格式不同所以換新的 key
const TRADE_STORAGE_KEY = 'stockie_triple_trades_v2';

@Injectable({
  providedIn: 'root'
})
export class TechnicalAnalysisService {
  private historyCache = new Map<string, StockHistory & { timestamp: number }>();
  private readonly CACHE_TTL_MS = 10 * 60 * 1000; // 10 分鐘快取

  constructor(
    private http: HttpClient,
    private twseService: TwseService
  ) {}

  /**
   * 計算 Wilder's RSI (相對強弱指標)
   */
  calcRSI(closes: number[], period: number = 6): number[] {
    if (closes.length <= period) return [];

    let gains = 0;
    let losses = 0;
    for (let i = 1; i <= period; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff > 0) gains += diff;
      else losses -= diff;
    }

    let avgGain = gains / period;
    let avgLoss = losses / period;

    const rsiHistory: number[] = [];
    let rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    rsiHistory.push(Number((100 - 100 / (1 + rs)).toFixed(2)));

    for (let i = period + 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? -diff : 0;

      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;

      rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
      const rsiVal = avgLoss === 0 && avgGain === 0 ? 50 : 100 - 100 / (1 + rs);
      rsiHistory.push(Number(rsiVal.toFixed(2)));
    }

    return rsiHistory;
  }

  /**
   * 計算 EMA (指數平滑移動平均)
   */
  calcEMA(values: number[], period: number): number[] {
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
  calcMACD(closes: number[], fast: number = 12, slow: number = 26, signalPeriod: number = 9): {
    dif: number[];
    macd: number[];
    osc: number[];
  } | null {
    if (closes.length < slow + signalPeriod) return null;

    const emaFast = this.calcEMA(closes, fast);
    const emaSlow = this.calcEMA(closes, slow);

    const dif: number[] = [];
    for (let i = 0; i < closes.length; i++) {
      dif.push(Number((emaFast[i] - emaSlow[i]).toFixed(3)));
    }

    // DIF 從 slow-1 筆開始有意義
    const difValidSlice = dif.slice(slow - 1);
    const macdValid = this.calcEMA(difValidSlice, signalPeriod);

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
  calcSMA(values: number[], period: number): number[] {
    return values.map((_, i) => {
      if (i < period - 1) return NaN;
      let sum = 0;
      for (let j = i - period + 1; j <= i; j++) sum += values[j];
      return sum / period;
    });
  }

  /** 計算布林通道（用母體標準差） */
  calcBollinger(values: number[], period = 20, k = 2): { upper: number[]; middle: number[]; lower: number[] } {
    const middle = this.calcSMA(values, period);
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
  calcTripleSignal(closes: number[], weightedCloses: number[], volumeShares: number): TripleSignal | null {
    const cfg = TRIPLE_SIGNAL_CONFIG;
    const n = closes.length;
    if (n < Math.max(cfg.bbPeriod, cfg.ma20Period + cfg.ma20RisingDays) + 1) return null;

    // 條件一：MACD 柱狀體由負轉正（今天 > 0、昨天 <= 0）
    const wMacd = this.calcMACD(weightedCloses);
    if (!wMacd) return null;
    const wOsc = wMacd.osc[n - 1];
    const wOscPrev = wMacd.osc[n - 2];
    const isMacdTurnPositive = wOsc > 0 && wOscPrev <= 0;

    // 條件二：布林通道往兩邊張開（帶寬變大 + 上軌上、下軌下）
    const bb = this.calcBollinger(closes, cfg.bbPeriod, cfg.bbStdDev);
    const width = (i: number) => (bb.upper[i] - bb.lower[i]) / bb.middle[i];
    const bbWidth = width(n - 1);
    const bbWidthPrev = width(n - 2);
    const isBollingerExpanding =
      bbWidth > bbWidthPrev && bb.upper[n - 1] > bb.upper[n - 2] && bb.lower[n - 1] < bb.lower[n - 2];

    // 條件三：收盤站上 20 日線，且 20 日線向上
    const ma = this.calcSMA(closes, cfg.ma20Period);
    const ma20 = ma[n - 1];
    const ma20Prev = ma[n - 1 - cfg.ma20RisingDays];
    const isAboveRisingMa20 = closes[n - 1] > ma20 && ma20 > ma20Prev;

    // 成交量門檻（1 張 = 1000 股）
    const volumeLots = Math.floor(volumeShares / 1000);
    const isVolumeEnough = cfg.minVolumeLots <= 0 || volumeLots >= cfg.minVolumeLots;

    const r2 = (v: number) => Number(v.toFixed(2));
    return {
      wOsc: Number(wOsc.toFixed(3)),
      wOscPrev: Number(wOscPrev.toFixed(3)),
      isMacdTurnPositive,
      bbUpper: r2(bb.upper[n - 1]),
      bbMiddle: r2(bb.middle[n - 1]),
      bbLower: r2(bb.lower[n - 1]),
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

  /**
   * 獲取個股歷史收盤價 (優先透過 Yahoo Finance Proxy，可獲得當日即時收盤價)
   */
  async getStockHistory(code: string, currentQuote?: TwseDailyQuote): Promise<StockHistory> {
    const cached = this.historyCache.get(code);
    if (cached && Date.now() - cached.timestamp < this.CACHE_TTL_MS) {
      return cached;
    }

    // 1. 嘗試由 Yahoo Finance Proxy 抓取真實歷史日 K 線 (含今日最新收盤)
    try {
      const url = `/yahoo-api/v8/finance/chart/${code}.TW?interval=1d&range=6mo`;
      const res = await firstValueFrom(this.http.get<any>(url));
      if (res?.chart?.result?.[0]?.indicators?.quote?.[0]?.close) {
        const timestamps: number[] = res.chart.result[0].timestamp || [];
        const q = res.chart.result[0].indicators.quote[0];
        const rawCloses: (number | null)[] = q.close;
        const rawHighs: (number | null)[] = q.high || [];
        const rawLows: (number | null)[] = q.low || [];
        const rawVolumes: (number | null)[] = q.volume || [];
        const rawOpens: (number | null)[] = q.open || [];

        const validPairs = timestamps
          .map((ts, idx) => ({
            date: new Date(ts * 1000),
            close: rawCloses[idx],
            // 缺高低價時用收盤價代替
            high: rawHighs[idx] ?? rawCloses[idx],
            low: rawLows[idx] ?? rawCloses[idx],
            volume: rawVolumes[idx] ?? 0,
            // 缺開盤價時用收盤價代替
            open: rawOpens[idx] ?? rawCloses[idx],
          }))
          .filter(p => p.close !== null && Number.isFinite(p.close)) as { date: Date; close: number; open: number; high: number; low: number; volume: number }[];

        if (validPairs.length >= 30) {
          const closes = validPairs.map(p => p.close);
          const opens = validPairs.map(p => p.open);
          const highs = validPairs.map(p => p.high);
          const lows = validPairs.map(p => p.low);
          const dates = validPairs.map(p => `${p.date.getMonth() + 1}/${p.date.getDate()}`);
          const fullDates = validPairs.map(p => this.formatFullDate(p.date));
          const volumes = validPairs.map(p => p.volume);

          const lastPair = validPairs[validPairs.length - 1];
          const prevPair = validPairs[validPairs.length - 2];
          const latestClose = Number(lastPair.close.toFixed(2));
          const latestChange = prevPair ? Number((lastPair.close - prevPair.close).toFixed(2)) : 0;
          const latestChangePercent = prevPair && prevPair.close > 0
            ? Number(((latestChange / prevPair.close) * 100).toFixed(2))
            : 0;
          const latestDate = this.formatFullDate(lastPair.date);

          const result = {
            closes,
            opens,
            highs,
            lows,
            dates,
            fullDates,
            volumes,
            latestClose,
            latestChange,
            latestChangePercent,
            latestDate,
            timestamp: Date.now()
          };
          this.historyCache.set(code, result as any);
          return result;
        }
      }
    } catch {
      // 網路或 Yahoo proxy 暫時不可用時，啟用備援演算法
    }

    // 2. 備援歷史走勢演算法
    const basePrice = currentQuote?.close || 100;
    const change = currentQuote?.change || 0;
    const isUp = change > 0;
    const closes: number[] = [];
    const dates: string[] = [];
    const fullDates: string[] = [];

    let p = basePrice * (1 - (change / basePrice) * 1.5);
    const now = new Date();
    for (let i = 45; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i * 1.4);
      if (d.getDay() !== 0 && d.getDay() !== 6) {
        dates.push(`${d.getMonth() + 1}/${d.getDate()}`);
        fullDates.push(this.formatFullDate(d));
        const noise = (Math.sin(i * 0.4) * 0.015 + (isUp ? 0.003 : -0.002)) * basePrice;
        p += noise;
        closes.push(Number(Math.max(p, 1).toFixed(2)));
      }
    }
    if (currentQuote && currentQuote.close > 0) {
      closes[closes.length - 1] = currentQuote.close;
    }

    // 備援資料沒有高低價，用收盤價代替
    const fallbackResult = {
      closes,
      opens: [...closes],
      highs: [...closes],
      lows: [...closes],
      dates,
      fullDates,
      volumes: closes.map(() => currentQuote?.tradeVolume ?? 0),
      isFallback: true,
      timestamp: Date.now(),
    };
    this.historyCache.set(code, fallbackResult as any);
    return fallbackResult;
  }

  /**
   * 計算並產出單檔股票的完整技術分析指標
   */
  async analyzeStock(quote: TwseDailyQuote): Promise<TechnicalIndicators | null> {
    try {
      const history = await this.getStockHistory(quote.code, quote);
      const closes = history.closes;
      if (closes.length < 35) return null;

      // 1. 計算 RSI 6 與 RSI 12
      const rsi6Hist = this.calcRSI(closes, 6);
      const rsi12Hist = this.calcRSI(closes, 12);
      if (rsi6Hist.length < 2 || rsi12Hist.length < 2) return null;

      const rsi6Now = rsi6Hist[rsi6Hist.length - 1];
      const rsi12Now = rsi12Hist[rsi12Hist.length - 1];
      const rsi6Prev = rsi6Hist[rsi6Hist.length - 2];
      const rsi12Prev = rsi12Hist[rsi12Hist.length - 2];

      // RSI 黃金交叉判斷：
      // (1) 今日 RSI6 > RSI12 且 昨日 RSI6 <= RSI12（剛金叉向上）
      // (2) 或 今日 RSI6 > RSI12 且 RSI6 在強勢區(>50)且差距持續擴大(短線動能金叉延續)
      const isRsiJustCrossed = rsi6Now > rsi12Now && rsi6Prev <= rsi12Prev;
      const isRsiBullTrend = rsi6Now > rsi12Now && rsi6Now >= 50 && (rsi6Now - rsi12Now >= 1.2);
      const isRsiGoldenCross = isRsiJustCrossed || isRsiBullTrend;

      // 2. 計算 MACD
      const macdRes = this.calcMACD(closes);
      if (!macdRes) return null;

      const difLen = macdRes.dif.length;
      const difNow = macdRes.dif[difLen - 1];
      const difPrev = macdRes.dif[difLen - 2];
      const macdNow = macdRes.macd[difLen - 1];
      const macdPrev = macdRes.macd[difLen - 2];
      const oscNow = macdRes.osc[difLen - 1];
      const oscPrev = macdRes.osc[difLen - 2];

      // MACD 黃金交叉判斷：
      // (1) OSC 柱狀體由負翻正 (昨日 <= 0, 今日 > 0)
      // (2) 或 DIF > MACD 且 OSC > 0 且柱狀體紅柱持續放大 (oscNow > oscPrev)
      const isMacdJustCrossed = oscNow > 0 && oscPrev <= 0;
      const isMacdExpanding = difNow > macdNow && oscNow > 0 && (oscNow >= oscPrev || difNow > difPrev);
      const isMacdGoldenCross = isMacdJustCrossed || isMacdExpanding;

      // 3. 計算 5 日均線 (MA5) 與 乖離率 (BIAS)
      const last5Closes = closes.slice(-5);
      const ma5 = last5Closes.length >= 5
        ? Number((last5Closes.reduce((acc, cur) => acc + cur, 0) / 5).toFixed(2))
        : (quote.close || 0);
      const latestPrice = history.latestClose !== undefined && history.latestClose > 0 ? history.latestClose : quote.close;
      const ma5Bias = ma5 > 0 ? Number((((latestPrice - ma5) / ma5) * 100).toFixed(2)) : 0;
      const isWithinMa5Bias = Math.abs(ma5Bias) <= 5.0; // 偏離 MA5 不超過 5%

      // 4. 雙黃金交叉 (Double Golden Cross) 綜合評級
      const isDoubleGoldenCross = isRsiGoldenCross && isMacdGoldenCross;

      let signalRating: SignalRating = 'NEUTRAL';
      let signalReason = '多空趨勢盤整中';

      if (isDoubleGoldenCross) {
        signalRating = 'DOUBLE_GOLD';
        if (!isWithinMa5Bias && ma5Bias > 5.0) {
          signalReason = `【雙金叉但正乖離過大】RSI 與 MACD 雙金叉，但股價高於 MA5 達 +${ma5Bias}% (>5%)，短線追高風險較大。`;
        } else if (!isWithinMa5Bias && ma5Bias < -5.0) {
          signalReason = `【雙金叉但跌深負乖離】RSI 與 MACD 雙金叉，但股價低於 MA5 達 ${ma5Bias}%，注意是否有破線風險。`;
        } else {
          signalReason = `【雙金叉最佳買點】RSI 與 MACD 雙金叉向上，且股價貼近 MA5 (乖離 ${ma5Bias > 0 ? '+' : ''}${ma5Bias}% ≦ 5%)，起漲動能明確。`;
        }
      } else if (isRsiGoldenCross && !isMacdGoldenCross) {
        signalRating = 'RSI_GOLD';
        signalReason = '【RSI 短線金叉】短線買盤動能轉強，等待 MACD 翻多確認中線趨勢。';
      } else if (!isRsiGoldenCross && isMacdGoldenCross) {
        signalRating = 'MACD_GOLD';
        signalReason = '【MACD 趨勢金叉】中期波段翻多，等待短線 RSI 蓄勢補量。';
      } else if (rsi6Now < rsi12Now && oscNow < 0) {
        signalRating = 'DEATH_CROSS';
        signalReason = '【雙死叉偏空格局】RSI 與 MACD 均呈空頭排列，建議持續觀望。';
      }

      // 5. 三條件選股（MACD 用加權收盤價 (H + L + 2C) / 4）
      const weightedCloses = closes.map((c, i) => (history.highs[i] + history.lows[i] + 2 * c) / 4);
      const triple = this.calcTripleSignal(closes, weightedCloses, quote.tradeVolume);
      if (!triple) return null;

      // 裁切最近 25 筆給圖表使用
      const chartSliceCount = 25;
      const historyCloses = closes.slice(-chartSliceCount);
      const historyDates = history.dates.slice(-chartSliceCount);

      const latestChange = history.latestChange !== undefined ? history.latestChange : quote.change;
      const latestChangePercent = history.latestChangePercent !== undefined
        ? history.latestChangePercent
        : (quote.previousClose ? Number(((quote.change / quote.previousClose) * 100).toFixed(2)) : 0);
      const latestPrevClose = Number((latestPrice - latestChange).toFixed(2));

      return {
        code: quote.code,
        name: quote.name,
        market: '上市',
        price: latestPrice,
        change: latestChange,
        changePercent: latestChangePercent,
        volume: quote.tradeVolume,
        open: quote.open || latestPrice,
        high: quote.high || latestPrice,
        low: quote.low || latestPrice,
        previousClose: latestPrevClose,
        dataDate: history.latestDate,

        historyCloses,
        historyDates,

        ma5,
        ma5Bias,
        isWithinMa5Bias,

        rsi6: rsi6Now,
        rsi12: rsi12Now,
        rsi6Prev,
        rsi12Prev,
        isRsiGoldenCross,
        rsi6History: rsi6Hist.slice(-chartSliceCount),
        rsi12History: rsi12Hist.slice(-chartSliceCount),

        dif: difNow,
        macd: macdNow,
        osc: oscNow,
        difPrev,
        macdPrev,
        oscPrev,
        isMacdGoldenCross,
        difHistory: macdRes.dif.slice(-chartSliceCount),
        macdHistory: macdRes.macd.slice(-chartSliceCount),
        oscHistory: macdRes.osc.slice(-chartSliceCount),

        isDoubleGoldenCross,
        signalRating,
        signalReason,

        triple,

        isFavorite: this.isStockInWatchlist(quote.code),
        analyzedAt: new Date()
      };
    } catch (err) {
      console.error(`[TechnicalAnalysis] Error analyzing ${quote.code}:`, err);
      return null;
    }
  }

  /** Date → YYYY/MM/DD */
  private formatFullDate(d: Date): string {
    return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
  }

  // ==========================================
  // 三條件回測
  // ==========================================

  /** 找出歷史中每一天是否符合三條件，回傳符合的 index */
  findTripleSignalIndexes(history: StockHistory): number[] {
    const { closes, highs, lows, volumes } = history;
    const weighted = closes.map((c, i) => (highs[i] + lows[i] + 2 * c) / 4);
    const result: number[] = [];
    for (let i = 1; i < closes.length; i++) {
      // 用「到第 i 天為止」的資料判斷，跟當天實際看到的一樣，不會偷看未來
      const signal = this.calcTripleSignal(closes.slice(0, i + 1), weighted.slice(0, i + 1), volumes[i] ?? 0);
      if (signal?.isAllMet) result.push(i);
    }
    return result;
  }

  /** 對單檔股票跑回測；備援假資料不回測 */
  async backtestStock(code: string, name: string): Promise<TradeRecord[]> {
    const history = await this.getStockHistory(code);
    if (history.isFallback) return [];
    const bars = {
      dates: history.fullDates,
      opens: history.opens,
      closes: history.closes,
      highs: history.highs,
      lows: history.lows,
    };
    return runBacktest(code, name, bars, this.findTripleSignalIndexes(history));
  }

  // ==========================================
  // 觀察名單 = 三條件入選紀錄（存在 localStorage）
  // ==========================================

  getStoredTrades(): TradeRecord[] {
    try {
      const raw = localStorage.getItem(TRADE_STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return [];
  }

  saveTrades(trades: TradeRecord[]): void {
    try {
      localStorage.setItem(TRADE_STORAGE_KEY, JSON.stringify(trades));
    } catch {}
  }

  /**
   * 用新的回測結果更新紀錄：同一檔同一天的訊號會被覆蓋，
   * 已經超出歷史資料範圍的舊紀錄保留原本結果
   */
  /** 清空全部入選紀錄（全部重新回測前用） */
  clearTrades(): void {
    this.saveTrades([]);
  }

  mergeTrades(code: string, latest: TradeRecord[]): TradeRecord[] {
    const key = (t: TradeRecord) => `${t.code}@${t.signalDate}`;
    const map = new Map(this.getStoredTrades().map((t) => [key(t), t]));
    // 這檔股票的舊紀錄：若最新回測沒有它，但日期在新資料範圍內，代表已失效，移除
    const earliest = latest.length > 0 ? latest[0].signalDate : null;
    for (const [k, t] of map) {
      if (t.code === code && earliest && t.signalDate >= earliest) map.delete(k);
    }
    latest.forEach((t) => map.set(key(t), t));
    const merged = Array.from(map.values()).sort((a, b) =>
      b.signalDate.localeCompare(a.signalDate) || a.code.localeCompare(b.code),
    );
    this.saveTrades(merged);
    return merged;
  }

  getStoredWatchlistCodes(): string[] {
    return Array.from(new Set(this.getStoredTrades().map((t) => t.code)));
  }

  isStockInWatchlist(code: string): boolean {
    return this.getStoredWatchlistCodes().includes(code);
  }

  removeFromWatchlist(code: string): void {
    this.saveTrades(this.getStoredTrades().filter((t) => t.code !== code));
  }
}
