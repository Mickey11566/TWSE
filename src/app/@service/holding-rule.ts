/**
 * 一檔持股每天收盤後怎麼處理：出場價往上調、跌破後等收紅、大盤弱時先賣賠錢的（純函式）
 * scripts/plan.mjs（操作單）和持股健檢共用，兩邊算出來的出場價才會一樣
 * 數字在 plan-rules.ts；Node 會直接執行這個檔，所以不要 import Angular
 */
import { PLAN_RULES as RULES, trailingPercentOf } from './plan-rules.ts';
import { calcSMA, priceWarnings, TIE } from './triple-signal.ts';
import type { ChipState, HoldingDay, HoldingState, PlanHolding, PlanWarning, WeakPeriod } from '../models/plan.model';
import type { StockHistory } from '../models/triple-signal.model';

/** 停損價 */
const lossPrice = (price: number) => price * (1 - RULES.stopLossPercent / 100);
/** 移動停利價：從最高收盤價回落幾 % 就賣，看當天的籌碼狀態和有沒有警訊 */
const trailingPrice = (high: number, state: ChipState, hasWarning: boolean) => high * (1 - trailingPercentOf(state, hasWarning) / 100);

/** 跌到這個價格了（剛好等於也算） */
export const isAtOrBelow = (close: number, price: number) => close <= price * (1 + TIE);
/** 比買進價低；剛好等於不算賠 */
export const isLosing = (close: number, price: number) => close < price * (1 - TIE);

/** 剛買進；股價都用還原股價（含股利） */
export function startHolding(price: number): HoldingState {
  return { price, high: price, stop: lossPrice(price), breach: null, exitReason: null };
}

/** 收盤後更新一天（直接修改 h）；exitReason 有值代表隔天開盤要賣 */
export function closeDay(h: HoldingState, { open, close, chipState, hasWarning, isMarketExit }: HoldingDay): void {
  // 跌破出場價就開始等紅K，收紅或等滿天數才在明天開盤賣
  if (h.breach && !h.exitReason) {
    h.breach.waited++;
    const isRed = close > open;
    if (isRed || h.breach.waited >= RULES.exitWaitDays) h.exitReason = h.breach.reason;
  } else if (!h.breach && isAtOrBelow(close, h.stop)) {
    h.breach = { reason: isAtOrBelow(close, lossPrice(h.price)) ? 'STOP' : 'TRAILING', waited: 0 };
  }
  h.high = Math.max(h.high, close);
  h.stop = Math.max(h.stop, trailingPrice(h.high, chipState, hasWarning)); // 只升不降
  // 大盤在季線下滿一定天數，還在賠錢的不等了
  if (isMarketExit && isLosing(close, h.price)) h.exitReason ??= 'MARKET';
}

/** 出場價是怎麼來的：買進價、最高收盤價，或之前停利較緊時提高過 */
export function stopBasis(h: HoldingState, chipState: ChipState, hasWarning: boolean): PlanHolding['stopBasis'] {
  if (h.stop <= lossPrice(h.price)) return 'STOP';
  return h.stop <= trailingPrice(h.high, chipState, hasWarning) ? 'TRAILING' : 'KEPT';
}

/** 大盤連續在季線下幾天；在季線上是 0 */
export function belowAverageDays(closes: number[]): number[] {
  const average = calcSMA(closes, RULES.marketMaDays);
  let days = 0;
  return closes.map((close, i) => (days = close < average[i] * (1 - TIE) ? days + 1 : 0)); // 剛好等於算在季線上
}

/** 大盤弱的期間：從連續在季線下滿規定天數那天，到站回季線的前一天 */
export function weakPeriods(dates: string[], belowDays: number[]): WeakPeriod[] {
  const periods: WeakPeriod[] = [];
  belowDays.forEach((days, i) => {
    if (days === RULES.marketExitDays) periods.push({ from: dates[i], to: dates[i] });
    else if (days > RULES.marketExitDays) periods.at(-1)!.to = dates[i];
  });
  return periods;
}

/**
 * 回傳「第 i 天有哪些警訊」的函式：股價警訊，再加上營收轉弱
 * @param growth 每天看到的 3 個月營收年增率
 */
export function holdingWarnings(history: StockHistory, growth: (number | null)[]): (i: number) => PlanWarning[] {
  const priceWarningsAt = priceWarnings(history);
  return (i) => {
    const percent = growth[i];
    const isWeak = percent !== null && percent < 0;
    return [...(isWeak ? [{ type: 'REVENUE' as const, percent: Number(percent.toFixed(1)) }] : []), ...priceWarningsAt(i)];
  };
}
