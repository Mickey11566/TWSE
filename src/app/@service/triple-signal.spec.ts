import {
  calcBollinger,
  calcSMA,
  calcTripleSignal,
  findTripleSignalIndexes,
  isCommonStock,
  isTradingNow,
  isUnsettled,
  mergeSameDay,
  parseYahooChart,
  priceWarnings,
  rollingMax,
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
    expect(calcTripleSignal(closes, closes, 500_000)!.isVolumeEnough).toBeTrue(); // 剛好 500 張算有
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

describe('股價警訊', () => {
  const DAYS = 90;
  /** 平盤 100 元、每天一樣的量；change 可以改某幾天 */
  const history = (change: (h: Record<'closes' | 'highs' | 'lows' | 'volumes' | 'adjusts', number[]>) => void) => {
    const fill = (value: number) => new Array<number>(DAYS).fill(value);
    const h = { closes: fill(100), highs: fill(101), lows: fill(99), volumes: fill(1000), adjusts: fill(1) };
    change(h);
    return { ...h, fullDates: h.closes.map((_, i) => `D${i}`) };
  };
  const types = (h: ReturnType<typeof history>, day: number) => priceWarnings(h)(day).map((w) => w.type);
  /** 第 70 天跌 drop %，成交量是 volume（平常 1000） */
  const plunge = (drop: number, volume: number) =>
    history((h) => {
      h.closes.fill(100 - drop, 70);
      h.lows.fill(100 - drop, 70);
      h.volumes[70] = volume;
    });

  it('平盤沒有警訊；比季線高 50% 以上算漲太多', () => {
    expect(types(history(() => {}), 80)).toEqual([]);
    const high = history((h) => h.closes.fill(170, 85));
    expect(priceWarnings(high)(85)).toEqual([{ type: 'FAR', percent: 68 }]); // 季線是 101.17
  });

  it('停止交易的日子沒有量，不會讓恢復交易那天誤判成爆量', () => {
    const afterHalt = (volume: number) => {
      const h = plunge(6, volume);
      h.volumes.fill(0, 60, 70);
      return types(h, 70);
    };
    expect([afterHalt(1500), afterHalt(2500)]).toEqual([[], ['PLUNGE']]); // 平常的 1.5 倍不算，2.5 倍才算
  });

  it('爆量長黑：跌超過 5% 又量大 2 倍，之後 10 個交易日都算；除息不算下跌', () => {
    expect([69, 70, 79, 80].map((day) => types(plunge(6, 2500), day))).toEqual([[], ['PLUNGE'], ['PLUNGE'], []]);
    expect([types(plunge(6, 1500), 70), types(plunge(4, 2500), 70)]).toEqual([[], []]);
    const dividend = plunge(6, 2500);
    dividend.adjusts.fill(0.94, 0, 70);
    expect(types(dividend, 70)).toEqual([]);
  });

  it('爆量見頂：量大 4 倍、創 60 天新高，收盤卻在當天下半部', () => {
    const climax = (high: number, volume: number) =>
      history((h) => {
        h.highs[70] = high;
        h.volumes[70] = volume;
      });
    expect(priceWarnings(climax(110, 5000))(70)).toEqual([{ type: 'CLIMAX', date: 'D70' }]);
    expect([types(climax(110, 3000), 70), types(climax(100.5, 5000), 70)]).toEqual([[], []]);
  });

  it('60 天新高：連今天看 60 個交易日，更早的高點不算；一年高點是今天和前 240 天', () => {
    const withOldHigh = (day: number) =>
      history((h) => {
        h.highs[70] = 110;
        h.volumes[70] = 5000;
        h.highs[day] = 120;
      });
    expect([types(withOldHigh(11), 70), types(withOldHigh(10), 70)]).toEqual([[], ['CLIMAX']]);
    expect([rollingMax([5, 1, 1, 1], 3).at(-1), rollingMax([5, 1, 1, 1, 1], 3).at(-1)]).toEqual([5, 1]);
  });

  it('爆量見頂：收盤剛好在正中間不算下半部；股價換算過、有小數誤差也一樣', () => {
    const middle = (scale: number) =>
      history((h) => {
        for (const list of [h.closes, h.highs, h.lows]) list.forEach((price, i) => (list[i] = price * scale));
        h.volumes[70] = 5000;
      });
    expect([1, 1.05, 0.93].map((scale) => types(middle(scale), 70))).toEqual([[], [], []]);
  });

  it('今天還沒 13:30 收盤才算盤中', () => {
    const at = (time: string) => Date.parse(`2026-12-24T${time}:00+08:00`);
    expect(isTradingNow('2026/12/24', at('10:00'))).toBeTrue();
    expect([isTradingNow('2026/12/24', at('13:30')), isTradingNow('2026/12/23', at('10:00')), isTradingNow(undefined)]).toEqual([false, false, false]);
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
    expect(yahooHistoryQuery(morning + 4 * 3600_000)).toBe(yahooHistoryQuery(morning));
  });

  it('收盤半小時後換一個網址，才不會拿到收盤前存下來的股價', () => {
    const at = (time: string) => yahooHistoryQuery(Date.parse(`2026-12-23T${time}:00+08:00`));
    expect(at('13:59')).toBe(at('09:00'));
    expect(at('14:00')).not.toBe(at('13:59'));
    expect(at('23:59')).toBe(at('14:00'));
  });

  it('收盤價到了才算數：盤中、剛收盤的不算；最後一筆成交在收盤前的，多等半小時', () => {
    const at = (time: string) => Date.parse(`2026-12-23T${time}+08:00`);
    const unsettled = (lastTrade: string, times: string[]) =>
      times.map((now) => isUnsettled({ fullDates: ['2026/12/22', '2026/12/23'], lastTradeTime: at(lastTrade) / 1000 }, at(now)));
    expect(unsettled('13:30:06', ['13:20:00', '13:59:00', '14:00:00'])).toEqual([true, true, false]);
    expect(unsettled('13:24:59', ['14:00:00', '14:29:00', '14:30:00'])).toEqual([true, true, false]);
    // 讀不到成交時間，或最後一天是昨天
    expect(isUnsettled({ fullDates: ['2026/12/23'] }, at('14:00:00'))).toBeFalse();
    expect(isUnsettled({ fullDates: ['2026/12/22'] }, at('10:00:00'))).toBeFalse();
  });

  it('5 年以前的資料只拿來算指標', () => {
    const h = parseYahooChart(chart(steady(6 * 365)))!;
    expect(h.startIndex).toBeGreaterThan(300);
    expect(h.fullDates[h.startIndex] >= '2021/12/23').toBeTrue();
    expect(h.fullDates[h.startIndex - 1] < '2021/12/23').toBeTrue();
  });

  it('Yahoo 把今天列成兩列：合成一天，開盤用前面的、收盤用後面的，高低和成交量取最大範圍', () => {
    const json: ReturnType<typeof chart> = JSON.parse(JSON.stringify(chart(steady(40)))); // 開盤、收盤、還原價原本是同一個陣列，要分開
    const [{ timestamp, indicators }] = json.chart.result;
    const [quote] = indicators.quote as Record<string, (number | null)[]>[];
    const add = (list: (number | null)[], value: number | null) => list.push(value);
    timestamp.push(timestamp.at(-1)! + 4.5 * 3600); // 同一天 13:30
    add(quote['close'], 103);
    add(quote['open'], null);
    add(quote['high'], 104);
    add(quote['low'], 98);
    add(quote['volume'], 700);
    add(indicators.adjclose[0].adjclose, 103);
    const h = parseYahooChart(mergeSameDay(json))!;
    expect([h.fullDates.length, h.fullDates.at(-1)]).toEqual([40, '2026/12/23']);
    expect([h.opens, h.highs, h.lows, h.closes, h.volumes].map((list) => list.at(-1))).toEqual([100, 104, 98, 103, 1000]);
    expect(mergeSameDay(chart(steady(40)))).toEqual(chart(steady(40))); // 平常不動
    expect(mergeSameDay(null)).toBeNull();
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
