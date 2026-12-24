import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';
import { TwseService } from './twse.service';
import { backtestSide } from './backtest';
import {
  calcMACD,
  calcTripleSignal,
  findTripleSignalIndexes,
  isTradingNow,
  parseYahooChart,
  yahooHistoryQuery,
} from './triple-signal';
import type { TradeRecord } from '../models/backtest.model';
import type { DailyTrades, SignalRating, TechnicalIndicators } from '../models/technical-analysis.model';
import type { StockInfo } from '../models/stock-info.model';
import type { StockHistory } from '../models/triple-signal.model';
import type { TwseDailyQuote } from '../models/twse.model';

// v5：改成隔天收盤買、有警訊縮緊停利，舊紀錄不能混用所以換新的 key
const TRADE_STORAGE_KEY = 'stockie_triple_trades_v5';
/** 目前紀錄是什麼時候算的（ISO 時間） */
const TRADE_TIME_KEY = 'stockie_triple_trades_time_v5';
/** 舊版留下的紀錄，用不到了，清掉以免佔空間 */
const OLD_KEYS = [
  'stockie_triple_trades_v2',
  'stockie_triple_trades_time',
  'stockie_triple_trades_v3',
  'stockie_triple_trades_time_v3',
  'stockie_triple_trades_v4',
  'stockie_triple_trades_time_v4',
];

@Injectable({
  providedIn: 'root'
})
export class TechnicalAnalysisService {
  private historyCache = new Map<string, StockHistory & { timestamp: number }>();
  private readonly CACHE_TTL_MS = 10 * 60 * 1000; // 10 分鐘快取

  constructor(
    private http: HttpClient,
    private twseService: TwseService
  ) {
    OLD_KEYS.forEach((key) => localStorage.removeItem(key));
  }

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
   * 由 Yahoo Finance Proxy 取得個股日 K 線（含當日最新價）。
   * 抓不到或資料不足 30 天時回傳 null，不產生替代資料，也不快取，下次可重試。
   */
  async getStockHistory(
    code: string,
    suffix: '.TW' | '.TWO' = '.TW', // 上市 .TW、上櫃 .TWO
  ): Promise<StockHistory | null> {
    const symbol = code + suffix;
    const cached = this.historyCache.get(symbol);
    if (cached && Date.now() - cached.timestamp < this.CACHE_TTL_MS) {
      return cached;
    }

    try {
      const url = `/yahoo-api/v8/finance/chart/${symbol}?${yahooHistoryQuery()}`;
      const res = await firstValueFrom(this.http.get<any>(url));
      const history = parseYahooChart(res);
      if (history) {
        const latest = { ...history, isUnfinished: isTradingNow(history.latestDate) };
        this.historyCache.set(symbol, { ...latest, timestamp: Date.now() });
        return latest;
      }
    } catch (err) {
      console.warn(`[TechnicalAnalysis] 抓不到 ${symbol} 的股價:`, err);
    }
    return null;
  }

  /**
   * 計算並產出單檔股票的完整技術分析指標；抓不到股價或資料不足時回傳 null
   */
  async analyzeStock(
    quote: TwseDailyQuote,
    suffix: '.TW' | '.TWO' = '.TW',
  ): Promise<TechnicalIndicators | null> {
    try {
      const history = await this.getStockHistory(quote.code, suffix);
      if (!history) return null;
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
      const macdRes = calcMACD(closes);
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
      const adjustedCloses = closes.map((c, i) => c * history.adjusts[i]);
      const triple = calcTripleSignal(closes, weightedCloses, quote.tradeVolume, adjustedCloses);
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
        market: suffix === '.TWO' ? '上櫃' : '上市',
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

  /**
   * 分析雷達清單以外的股票（上櫃、非電子）；沒有證交所的報價，所以用股價歷史的最後一天
   * 不知道是上市還是上櫃（market 是空的）時，兩個都試
   */
  async analyzeOther({ code, name, market }: StockInfo): Promise<TechnicalIndicators | null> {
    const suffixes = market === 'TPEX' ? (['.TWO'] as const) : market ? (['.TW'] as const) : (['.TW', '.TWO'] as const);
    for (const suffix of suffixes) {
      const history = await this.getStockHistory(code, suffix);
      if (!history) continue;
      const last = history.closes.length - 1;
      const round = (value: number) => Number(value.toFixed(2));
      const [close, previousClose] = [round(history.closes[last]), round(history.closes[last - 1])];
      const quote: TwseDailyQuote = {
        code,
        name: name || code,
        tradeVolume: history.volumes[last],
        open: round(history.opens[last]),
        high: round(history.highs[last]),
        low: round(history.lows[last]),
        close,
        change: round(close - previousClose),
        previousClose,
      };
      return this.analyzeStock(quote, suffix);
    }
    return null;
  }

  // ==========================================
  // 三條件回測
  // ==========================================

  /** 對單檔股票跑作多與作空的回測；抓不到股價時回傳 null */
  async backtestStock(code: string, name: string): Promise<TradeRecord[] | null> {
    const history = await this.getStockHistory(code);
    if (!history) return null;
    // 作多和作空分開算，不互相影響
    return (['LONG', 'SHORT'] as const).flatMap((side) =>
      backtestSide(code, name, history, findTripleSignalIndexes(history, side), side),
    );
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
   * 讀每日排程算好的結果；比目前的紀錄新才會取代。
   * 沒有這個檔（例如本機開發）時回傳 null
   */
  async loadDailyTrades(): Promise<DailyTrades | null> {
    try {
      const daily = await firstValueFrom(this.http.get<DailyTrades>('data/triple-trades.json'));
      if (!daily?.generatedAt || !Array.isArray(daily.trades)) return null;
      if (daily.generatedAt > this.getTradesTime()) {
        this.saveTrades(daily.trades);
        this.markTradesTime(daily.generatedAt);
      }
      return daily;
    } catch {
      return null;
    }
  }

  /** 目前紀錄的計算時間（ISO），沒有就是空字串 */
  getTradesTime(): string {
    return localStorage.getItem(TRADE_TIME_KEY) ?? '';
  }

  /** 記下紀錄的計算時間，避免較舊的每日結果蓋掉手動回測 */
  markTradesTime(time = new Date().toISOString()): void {
    try {
      localStorage.setItem(TRADE_TIME_KEY, time);
    } catch {}
  }

  /** 整批換掉入選紀錄，入選日新的排前面 */
  replaceTrades(trades: TradeRecord[]): TradeRecord[] {
    const sorted = sortTrades(trades);
    this.saveTrades(sorted);
    return sorted;
  }

  /**
   * 用新的回測結果更新紀錄：同一檔同一天的訊號會被覆蓋，
   * 已經超出歷史資料範圍的舊紀錄保留原本結果
   */
  mergeTrades(code: string, latest: TradeRecord[]): TradeRecord[] {
    const key = (t: TradeRecord) => `${t.code}@${t.signalDate}`;
    const map = new Map(this.getStoredTrades().map((t) => [key(t), t]));
    // 這檔股票的舊紀錄：若最新回測沒有它，但日期在新資料範圍內，代表已失效，移除
    const earliest = latest.map((t) => t.signalDate).sort()[0] ?? null;
    for (const [k, t] of map) {
      if (t.code === code && earliest && t.signalDate >= earliest) map.delete(k);
    }
    latest.forEach((t) => map.set(key(t), t));
    return this.replaceTrades(Array.from(map.values()));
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

function sortTrades(trades: TradeRecord[]): TradeRecord[] {
  return [...trades].sort((a, b) => b.signalDate.localeCompare(a.signalDate) || a.code.localeCompare(b.code));
}
