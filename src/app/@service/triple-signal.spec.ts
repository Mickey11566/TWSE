import {
  calcBollinger,
  calcSMA,
  calcTripleSignal,
  findTripleSignalIndexes,
  isCommonStock,
  parseYahooChart,
  yahooHistoryQuery,
} from './triple-signal';
import type { StockHistory } from '../models/triple-signal.model';

describe('三條件選股', () => {
  it('SMA 與布林中軌一致，上軌 > 中軌 > 下軌', () => {
    const values = Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i) * 3);
    const sma = calcSMA(values, 20);
    const bb = calcBollinger(values, 20, 2);
    expect(Number.isNaN(sma[18])).toBeTrue();
    expect(bb.middle[29]).toBeCloseTo(sma[29], 8);
    expect(bb.upper[29]).toBeGreaterThan(bb.middle[29]);
    expect(bb.lower[29]).toBeLessThan(bb.middle[29]);
  });

  it('盤整後最後一天大漲：三條件全部成立', () => {
    // 40 天上升趨勢（月線向上）→ 8 天回檔（MACD 柱狀體轉負）→ 最後一天突破大漲
    const closes: number[] = [];
    for (let i = 0; i < 40; i++) closes.push(100 + i * 0.5);
    for (let i = 1; i <= 8; i++) closes.push(119.5 - i * 0.6);
    closes.push(132);

    const r = calcTripleSignal(closes, closes, 800_000)!;
    expect(r.isMacdTurnPositive).withContext(`osc ${r.wOscPrev} -> ${r.wOsc}`).toBeTrue();
    expect(r.isBollingerExpanding).toBeTrue();
    expect(r.isAboveRisingMa20).toBeTrue();
    expect(r.volumeLots).toBe(800);
    expect(r.isNearYearHigh).toBeTrue();
    expect(r.isAllMet).toBeTrue();

    // 同樣的走勢，但一年內曾經高很多 → 離高點太遠，不入選
    const far = calcTripleSignal([200, ...closes], [200, ...closes], 800_000)!;
    expect(far.fromYearHigh).toBe(34);
    expect(far.isAllMet).toBeFalse();
  });

  it('反彈後最後一天大跌：作空三條件全部成立，作多不成立', () => {
    // 和上一個測試上下顛倒
    const closes: number[] = [];
    for (let i = 0; i < 40; i++) closes.push(140 - i * 0.5);
    for (let i = 1; i <= 8; i++) closes.push(120.5 + i * 0.6);
    closes.push(108);

    const r = calcTripleSignal(closes, closes, 800_000)!;
    expect(r.isMacdTurnNegative).withContext(`osc ${r.wOscPrev} -> ${r.wOsc}`).toBeTrue();
    expect(r.isBollingerExpanding).toBeTrue();
    expect(r.isBelowFallingMa20).toBeTrue();
    expect(r.isNearYearLow).toBeTrue();
    expect(r.isAllMetShort).toBeTrue();
    expect(r.isAllMet).toBeFalse();
  });

  it('成交量不足 500 張時不成立', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 100 + i);
    const r = calcTripleSignal(closes, closes, 499_999)!;
    expect(r.isVolumeEnough).toBeFalse();
    expect(r.isAllMet).toBeFalse();
  });

  it('一路下跌：站上上揚月線不成立', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 200 - i);
    const r = calcTripleSignal(closes, closes, 1_000_000)!;
    expect(r.isAboveRisingMa20).toBeFalse();
    expect(r.isAllMet).toBeFalse();
  });

  it('資料不足時回傳 null', () => {
    expect(calcTripleSignal([1, 2, 3], [1, 2, 3], 0)).toBeNull();
  });

  it('一次算好的訊號日，和每天只看當天以前資料的結果相同', () => {
    // 固定種子的隨機走勢，約五年
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let price = 100;
    const closes = Array.from({ length: 1200 }, () => (price *= 1 + (random() - 0.5) * 0.05));
    const highs = closes.map((c) => c + 1);
    const lows = closes.map((c) => c - 1.2);
    const volumes = closes.map((_, i) => (i % 5 === 0 ? 400_000 : 900_000));
    const weighted = closes.map((c, i) => (highs[i] + lows[i] + 2 * c) / 4);

    const daily = (key: 'isAllMet' | 'isAllMetShort') =>
      closes
        .map((_, i) => i)
        .filter((i) => calcTripleSignal(closes.slice(0, i + 1), weighted.slice(0, i + 1), volumes[i])?.[key]);
    const history: StockHistory = {
      closes, opens: closes, highs, lows, volumes,
      adjusts: closes.map(() => 1), volatility: [], startIndex: 0, dates: [], fullDates: [],
    };

    expect(daily('isAllMet').length).toBeGreaterThan(0);
    expect(daily('isAllMetShort').length).toBeGreaterThan(0);
    expect(findTripleSignalIndexes(history)).toEqual(daily('isAllMet'));
    expect(findTripleSignalIndexes(history, 'SHORT')).toEqual(daily('isAllMetShort'));
    // 期間以前的訊號不列入
    const later = daily('isAllMet')[1];
    expect(findTripleSignalIndexes({ ...history, startIndex: later })).toEqual(daily('isAllMet').slice(1));
  });
});

describe('股價資料', () => {
  const DAY = 86_400;
  /** 做一份 Yahoo 回應：每天一根 K 棒，高低價為收盤 ±1 */
  const chart = (closes: (number | null)[], adjusted = closes) => {
    const end = Date.UTC(2026, 11, 23, 1) / 1000;
    const near = (diff: number) => closes.map((c) => (c === null ? null : c + diff));
    return {
      chart: {
        result: [{
          timestamp: closes.map((_, i) => end - (closes.length - 1 - i) * DAY),
          indicators: {
            quote: [{ close: closes, open: closes, high: near(1), low: near(-1), volume: closes.map(() => 1000) }],
            adjclose: [{ adjclose: adjusted }],
          },
        }],
      },
    };
  };
  const steady = (n: number, price = 100) => new Array<number>(n).fill(price);

  it('只有個股算數，00 開頭的 ETF 與非 4 位數代號都排除', () => {
    expect(['2330', '1101', '9958'].every(isCommonStock)).toBeTrue();
    expect(['0050', '0056', '00878', '00631L', '2881A', ''].some(isCommonStock)).toBeFalse();
  });

  it('多抓一年來算近一年高點；同一天的查詢字串相同', () => {
    const morning = Date.UTC(2026, 11, 23, 1);
    const [, from, to] = yahooHistoryQuery(morning).match(/period1=(\d+)&period2=(\d+)/)!.map(Number);
    expect((to - from) / DAY / 365.25).toBeCloseTo(6, 1);
    expect(to * 1000).toBeGreaterThan(morning);
    expect(yahooHistoryQuery(morning + 5 * 3600_000)).toBe(yahooHistoryQuery(morning));
  });

  it('5 年以前的資料只拿來算指標', () => {
    const h = parseYahooChart(chart(steady(6 * 365)))!;
    expect(h.startIndex).toBeGreaterThan(300);
    expect(h.fullDates[h.startIndex] >= '2021/12/23').toBeTrue();
    expect(h.fullDates[h.startIndex - 1] < '2021/12/23').toBeTrue();
  });

  it('減資造成的跳空會抹平，正常漲跌不動', () => {
    const h = parseYahooChart(chart([...steady(20, 50), 75, 78, ...steady(10, 78)]))!;
    const price = h.closes.map((c, i) => c * h.adjusts[i]);
    expect(price[19]).toBeCloseTo(price[20]); // 50 → 75（+50%）視為減資
    expect(price[21] / price[20]).toBeCloseTo(1.04); // +4% 是正常漲幅
    expect(h.adjusts.at(-1)).toBe(1);
  });

  it('波動度：每天高低差 2、股價 100 → 2%', () => {
    const h = parseYahooChart(chart(steady(40)))!;
    expect(Number.isNaN(h.volatility[12])).toBeTrue();
    expect(h.volatility.at(-1)).toBeCloseTo(2);
  });
});
