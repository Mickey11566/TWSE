import { calcBollinger, calcSMA, calcTripleSignal, findTripleSignalIndexes } from './triple-signal';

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
    expect(r.isAllMet).toBeTrue();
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
    // 固定種子的隨機走勢，約兩年
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let price = 100;
    const closes = Array.from({ length: 480 }, () => (price *= 1 + (random() - 0.48) * 0.05));
    const highs = closes.map((c) => c + 1);
    const lows = closes.map((c) => c - 1.2);
    const volumes = closes.map((_, i) => (i % 5 === 0 ? 400_000 : 900_000));
    const weighted = closes.map((c, i) => (highs[i] + lows[i] + 2 * c) / 4);

    const daily = closes
      .map((_, i) => i)
      .filter((i) => calcTripleSignal(closes.slice(0, i + 1), weighted.slice(0, i + 1), volumes[i])?.isAllMet);
    const history = { closes, opens: closes, highs, lows, volumes, dates: [], fullDates: [] };

    expect(daily.length).toBeGreaterThan(0);
    expect(findTripleSignalIndexes(history)).toEqual(daily);
  });
});
