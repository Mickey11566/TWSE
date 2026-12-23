// 對照用的常見技術指標策略，參數都用最常見的預設值，沒有為了成績調整。
// triple 是台股雷達自己的策略（三條件＋靠近一年高點）
import { calcSMA, findTripleSignalIndexes, TRIPLE_SIGNAL_CONFIG } from '../src/app/@service/triple-signal.ts';

const MIN_HISTORY = 35; // 和三條件一樣，前面的天數不進場

/** KD(9,3,3)，起始值 50 */
export function calcKD({ closes, highs, lows }) {
  const k = [];
  const d = [];
  closes.forEach((close, i) => {
    let rsv = 50;
    if (i >= 8) {
      const high = Math.max(...highs.slice(i - 8, i + 1));
      const low = Math.min(...lows.slice(i - 8, i + 1));
      if (high > low) rsv = ((close - low) / (high - low)) * 100;
    }
    k.push(((k[i - 1] ?? 50) * 2 + rsv) / 3);
    d.push(((d[i - 1] ?? 50) * 2 + k[i]) / 3);
  });
  return { k, d };
}

/** RSI（Wilder 平滑），前 period 筆為 NaN */
export function calcRSI(closes, period = 14) {
  let gain = 0;
  let loss = 0;
  return closes.map((close, i) => {
    if (i === 0) return NaN;
    const diff = close - closes[i - 1];
    const up = Math.max(diff, 0);
    const down = Math.max(-diff, 0);
    if (i <= period) {
      gain += up / period;
      loss += down / period;
      if (i < period) return NaN;
    } else {
      gain = (gain * (period - 1) + up) / period;
      loss = (loss * (period - 1) + down) / period;
    }
    return loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  });
}

// 每條規則回傳「第 i 天是否符合」。資料不足時是 NaN，比大小一律不成立
const RULES = {
  // 20 日線穿越 60 日線
  'ma-cross': ({ closes }) => {
    const fast = calcSMA(closes, 20);
    const slow = calcSMA(closes, 60);
    return {
      LONG: (i) => fast[i] > slow[i] && fast[i - 1] <= slow[i - 1],
      SHORT: (i) => fast[i] < slow[i] && fast[i - 1] >= slow[i - 1],
    };
  },
  // 收盤突破前 20 日最高價（作空：跌破最低價）
  breakout: ({ closes, highs, lows }) => ({
    LONG: (i) => closes[i] > Math.max(...highs.slice(i - 20, i)),
    SHORT: (i) => closes[i] < Math.min(...lows.slice(i - 20, i)),
  }),
  // KD 低檔黃金交叉（作空：高檔死亡交叉）
  kd: (history) => {
    const { k, d } = calcKD(history);
    return {
      LONG: (i) => k[i] > d[i] && k[i - 1] <= d[i - 1] && k[i - 1] < 30,
      SHORT: (i) => k[i] < d[i] && k[i - 1] >= d[i - 1] && k[i - 1] > 70,
    };
  },
  // RSI(14) 從超賣區回升（作空：從超買區回落）
  rsi: ({ closes }) => {
    const rsi = calcRSI(closes);
    return {
      LONG: (i) => rsi[i] > 30 && rsi[i - 1] <= 30,
      SHORT: (i) => rsi[i] < 70 && rsi[i - 1] >= 70,
    };
  },
};

export const STRATEGY_KEYS = ['triple', ...Object.keys(RULES)];

/** 找出某策略的進場訊號日（index）；成交量門檻都和三條件相同 */
export function findStrategySignals(key, history, side) {
  if (key === 'triple') return findTripleSignalIndexes(history, side);
  const matches = RULES[key](history)[side];
  const minVolume = TRIPLE_SIGNAL_CONFIG.minVolumeLots * 1000;
  return history.closes
    .map((_, i) => i)
    .filter((i) => i >= Math.max(MIN_HISTORY - 1, history.startIndex) && history.volumes[i] >= minVolume && matches(i));
}
