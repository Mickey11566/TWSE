/**
 * 持股健檢：把使用者買的股票，從買進那天照操作單的出場規則一天一天走到最新一天，看現在該續抱還是賣（純函式）
 *
 * 每次檢查都用當下最新的股價、籌碼、營收、大盤從頭算，不存舊結論；市場一變，結論就會跟著變
 * 出場規則和操作單共用 holding-rule.ts，所以同一檔、同一天買的，兩邊的出場價會一樣
 */
import { dailyChips } from './chip-history';
import { isChipStale } from './data-freshness';
import { closeDay, holdingWarnings, isAtOrBelow, isLosing, startHolding, stopBasis } from './holding-rule';
import { PLAN_RULES as RULES, trailingPercentOf } from './plan-rules';
import { dailyRevenueGrowth } from './revenue-history';
import { isUnsettled } from './triple-signal';
import type { CheckupData, CheckupDay, CheckupInput, CheckupProfit, CheckupResult, CheckupVerdict } from '../models/checkup.model';
import type { StockHistory } from '../models/triple-signal.model';

const RECENT_DAYS = 5; // 列出最近幾天的結論
const MIN_HISTORY = 240; // 研究時只測過上市滿一年的股票
const THIN_AMOUNT = 10_000_000; // 日均成交額低於這個數字，研究時沒測過
const MARKET_LATE_DAYS = 10; // 大盤弱那天沒賣，幾個交易日內還是該賣；再久就沒差，照出場價處理
const IDLE_DAYS = 3; // 連續幾個交易日沒有成交，就提醒可能停止交易
const MIN_HALT_DAYS = 8; // 減資、分割前會停止交易，隔這麼多天以上才當作是
const BIG_ORDER_PERCENT = 1; // 股數超過日均量幾 %，自己賣就會把價格壓低

const round = (value: number, digits = 2) => Number(value.toFixed(digits));
const average = (list: number[]) => list.reduce((sum, v) => sum + v, 0) / (list.length || 1);
const comma = (value: number) => value.toLocaleString('en-US');

/** 在某個價格賣掉，扣掉手續費和證交稅後賺多少 */
export function profitAt(input: Pick<CheckupInput, 'price' | 'shares'>, price: number): CheckupProfit {
  const cost = input.price * input.shares * (1 + RULES.feePercent / 100);
  const income = price * input.shares * (1 - (RULES.feePercent + RULES.taxPercent) / 100);
  return { amount: Math.round(income - cost), percent: round((income / cost - 1) * 100, 1) };
}

/**
 * 最後一根 K 棒還不能用的先不看：盤中、剛收盤的還會變；沒有成交量、價格照抄前一天的，是 Yahoo 還沒更新好
 * 但本來就常常沒有成交的股票（冷門、停止交易），那天真的沒有人買賣，照樣算
 */
function finishedBars(history: StockHistory): StockHistory {
  const { closes, volumes } = history;
  const isUsuallyTraded = volumes.slice(-21, -1).every((v) => v > 0);
  const isCopied = isUsuallyTraded && !volumes.at(-1) && closes.at(-1) === closes.at(-2);
  if (!isCopied && !history.isUnfinished && !isUnsettled(history)) return history;
  return Object.fromEntries(Object.entries(history).map(([key, value]) => [key, Array.isArray(value) ? value.slice(0, -1) : value])) as unknown as StockHistory;
}

/** 從哪一天開始算；沒填日期就用「最近一次出現過這個均價」的那天，找不到是 -1 */
function findEntry({ fullDates, highs, lows }: StockHistory, { price, date }: CheckupInput): number {
  if (date) return fullDates.findIndex((d) => d >= date);
  return lows.map((low, i) => low <= price * 1.0005 && price <= highs[i] * 1.0005).lastIndexOf(true);
}

/**
 * 第 i 天的股價是不是被 parseYahooChart 抹平過（一天漲跌超過 11.5%，當成減資、分割，還原後剛好是平盤）
 * @returns 股價變成幾倍；沒有抹平是 1
 */
function leveledChange({ closes, adjusts }: StockHistory, i: number): number {
  const change = closes[i] / closes[i - 1];
  const isLeveled = Math.abs((change * adjusts[i]) / adjusts[i - 1] - 1) < 1e-6;
  return isLeveled && Math.abs(change - 1) > 0.11 ? change : 1;
}

/**
 * 把真的漲跌還原回來：Yahoo 漏掉一天，或連續漲跌停沒成交時，隔幾天的漲跌加起來也會超過 11.5%，不能當作沒漲跌。
 * 減資、分割前會停止交易一週以上，所以看隔了幾天來分辨
 */
function keepRealMoves(history: StockHistory): StockHistory {
  const { closes, fullDates } = history;
  const daysBefore = (i: number) => (Date.parse(fullDates[i]) - Date.parse(fullDates[i - 1])) / 86_400_000;
  const isReal = (i: number, change: number) => change > 0.6 && change < 1.5 && daysBefore(i) < MIN_HALT_DAYS;
  const adjusts = [...history.adjusts];
  let factor = 1;
  for (let i = closes.length - 1; i > 0; i--) {
    adjusts[i] *= factor;
    const change = leveledChange(history, i);
    if (change !== 1 && isReal(i, change)) factor /= change;
  }
  adjusts[0] *= factor;
  return { ...history, adjusts };
}

/** 買進後減資、分割等，讓股價一次變成幾倍；沒有就是 1 */
function jumpRatio(history: StockHistory, entry: number): number {
  let ratio = 1;
  for (let i = entry + 1; i < history.closes.length; i++) ratio *= leveledChange(history, i);
  return ratio;
}

/**
 * 均價換算成買進那天的股價水準。減資後，券商會把庫存頁的均價一起調整，
 * 所以看均價比較像調整前還是調整後的股價，再決定要不要換算
 */
function entryPriceOf(input: CheckupInput, history: StockHistory, entry: number, ratio: number): number {
  const distance = (price: number) => Math.abs(Math.log(price / history.closes[entry]));
  return distance(input.price / ratio) < distance(input.price) ? input.price / ratio : input.price;
}

/** 使用前要注意的事：日期是猜的、資料不夠新、規則沒測過這種股票等 */
function buildNotes(input: CheckupInput, history: StockHistory, entry: number, entryPrice: number, { plan, chips, revenue }: CheckupData): string[] {
  const { fullDates, closes, highs, lows, volumes } = history;
  const dataDate = fullDates.at(-1)!;
  const volume = average(volumes.slice(-20));
  const amount = average(closes.map((c, i) => c * volumes[i]).slice(-20));
  const orderPercent = (input.shares / volume) * 100;
  const isTooOld = !!input.date && input.date < fullDates[0];
  const isOutOfRange = entryPrice < lows[entry] * 0.9 || entryPrice > highs[entry] * 1.1;
  const changedOn = history.actions?.shareChanges.filter((date) => date > fullDates[entry]).at(-1);
  const isJumped = !!changedOn || Math.abs(jumpRatio(history, entry) - 1) > 0.11; // Yahoo 偶爾有一天價格錯得離譜，一上一下會抵銷，不算
  const exDate = history.actions?.next ?? '';
  const chipDate = chips?.flow[input.code] ? chips.weeks.at(-1)! : null;
  const range = `${comma(round(lows[entry]))}～${comma(round(highs[entry]))}`;
  const lastTraded = volumes.map((v) => v > 0).lastIndexOf(true); // 停止交易的股票，Yahoo 會每天照抄最後的價格
  const isStopped = volumes.length - 1 - lastTraded >= IDLE_DAYS;
  const notes: [boolean, string][] = [
    [!input.date, `沒填買進日期，先從最近一次出現過 ${comma(input.price)} 元的 ${fullDates[entry]} 開始算。日期會影響最高價和出場價，知道的話請填上。`],
    [isTooOld, `只抓得到 ${fullDates[0]} 以後的股價，從那天開始算。`],
    [isStopped, `${fullDates[lastTraded] ?? fullDates[0]} 以後就沒有成交，可能停止交易或太冷門。上面用的是那時候的價格，現在不一定賣得掉，請看券商或公司的公告。`],
    [!!history.isUnverified, '官方的收盤價或除權息讀不到，這次只用 Yahoo 的股價，出場價可能不準。請晚一點再檢查一次。'],
    [isJumped, `買進後${changedOn ? `（${changedOn}）` : ''}配股、減資或分割過，股數和股價都變了。均價和股數請用券商庫存頁現在的數字。`],
    [!!exDate && exDate <= dataDate, `這檔 ${exDate} 除權息，股價還不一定扣掉股利，出場價可能不準。晚上 7 點左右更新後再檢查一次。`],
    [exDate > dataDate, `這檔 ${exDate} 除權息：那天股價會少掉股利的部分，出場價也會跟著調低，不是下跌。`],
    [isOutOfRange && !isTooOld, `${fullDates[entry]} 的股價在 ${range} 之間，和均價差很多。分批買的沒關係；只買過一次的話，請確認日期和均價。`],
    [!!plan && plan.dataDate > dataDate, `這檔的股價只到 ${dataDate}，但 ${plan?.dataDate} 已經收盤，晚一點再檢查一次。`],
    [!!plan && plan.dataDate < dataDate, `大盤、籌碼、營收只到 ${plan?.dataDate}，晚上 7 點左右會更新，到時再檢查一次。`],
    [!plan, '讀不到大盤資料，大盤那一項先不判斷。'],
    [!chipDate, '讀不到這檔的籌碼資料，籌碼那一項當作普通。'],
    [!!chipDate && isChipStale(chipDate, dataDate), `籌碼資料只到 ${chipDate}，超過兩週沒更新，籌碼那一項可能不準。`],
    [!revenue?.revenue[input.code], '讀不到這檔的營收資料，警訊只看股價。'],
    [closes.length < MIN_HISTORY, '上市不到一年，這套規則沒有測過這麼新的股票。'],
    [!isStopped && amount < THIN_AMOUNT, `平均一天只成交約 ${comma(Math.round(amount / 10_000))} 萬元，不好賣，規則也沒有測過這麼冷門的股票。`],
    [!isStopped && orderPercent > BIG_ORDER_PERCENT, `你的股數是平均一天成交量的 ${round(orderPercent, 1)}%，一次賣會把價格壓低，分幾次賣比較好。`],
  ];
  return notes.filter(([isShown]) => isShown).map(([, text]) => text);
}

/** @returns 健檢結果；沒辦法檢查時回傳原因 */
export function checkHolding(input: CheckupInput, allBars: StockHistory, data: CheckupData): CheckupResult | string {
  const { plan, chips, revenue } = data;
  const history = keepRealMoves(finishedBars(allBars));
  const { fullDates, opens, closes, adjusts } = history;
  const last = closes.length - 1;
  const entry = findEntry(history, input);
  if (entry < 0) {
    return input.date
      ? `${input.date} 之後還沒有收盤價。今天才買的，等收盤後再檢查。`
      : `${fullDates[0]} 以後沒有出現過 ${comma(input.price)} 元。請確認均價，或填上第一次買進的日期。`;
  }

  const dailyChip = dailyChips(chips, input.code, history);
  const warningsAt = holdingWarnings(history, dailyRevenueGrowth(revenue, input.code, fullDates));
  /** 那天大盤是不是在弱勢期間；最後一段還沒結束的，之後的日子也算 */
  const weakPeriodAt = (date: string) =>
    plan?.market.weakPeriods?.find((p) => p.from <= date && (date <= p.to || p.to === plan.dataDate));

  // 從買進那天一天一天走到最新一天；股價都換成還原股價，除息才不會被當成下跌
  const entryPrice = entryPriceOf(input, history, entry, jumpRatio(history, entry));
  const h = startHolding(entryPrice * adjusts[entry]);
  let stopSignal: number | null = null; // 哪一天收盤後決定要賣（跌破出場價，而且等到收紅了）
  let marketSignal: number | null = null; // 哪一天因為大盤弱決定要賣
  let missedSignal: number | null = null; // 之前的賣出訊號，後來狀況變了、不算了
  let breach = { day: entry, stop: 0 }; // 最近一次跌到出場價是哪天、那天的出場價
  const days: CheckupDay[] = [];
  for (let i = entry; i <= last; i++) {
    const close = closes[i] * adjusts[i];
    // 該賣卻還抱著，後來漲回出場價之上：重新算續抱
    if (stopSignal !== null && !isAtOrBelow(close, h.stop)) {
      h.breach = null;
      h.exitReason = null;
      missedSignal = stopSignal;
      stopSignal = null;
    }
    const { stop } = h; // 今天要比的出場價；收盤後可能又提高
    // 大盤弱的那條下面另外算，因為使用者不一定當天就看到
    closeDay(h, { open: opens[i] * adjusts[i], close, chipState: dailyChip[i].state, hasWarning: warningsAt(i).length > 0, isMarketExit: false });
    if (h.breach?.waited === 0) breach = { day: i, stop };
    if (h.exitReason) stopSignal ??= i;

    const weak = weakPeriodAt(fullDates[i]);
    const isLoss = isLosing(close, h.price);
    if (weak?.from === fullDates[i] && isLoss) marketSignal = i;
    if (stopSignal !== null) marketSignal = null; // 已經跌破出場價該賣了，看那個就好
    if (marketSignal !== null && (!weak || !isLoss || i - marketSignal > MARKET_LATE_DAYS)) {
      missedSignal = marketSignal;
      marketSignal = null;
    }

    const signal = stopSignal ?? marketSignal;
    const verdict: CheckupVerdict = signal === i ? 'SELL' : signal !== null ? 'OVERDUE' : h.breach ? 'WAIT' : 'HOLD';
    days.push({ date: fullDates[i], close: round(closes[i]), stopPrice: round(h.stop / adjusts[i]), verdict });
  }

  const dateOf = (index: number | null) => (index === null ? null : fullDates[index]);
  const toRaw = (price: number) => round(price / adjusts[last]); // 還原股價 → 現在看到的股價
  const chip = dailyChip[last];
  const warnings = warningsAt(last);
  const hasWarning = warnings.length > 0;
  const lastPrice = round(closes[last]);
  const stopPrice = toRaw(h.stop);
  /** 停利縮緊後的出場價；沒有比現在高就是 null */
  const raisedStop = (trailingPercent: number) => {
    const price = toRaw(h.high * (1 - trailingPercent / 100));
    return price > stopPrice ? price : null;
  };
  return {
    dataDate: fullDates[last],
    entryDate: fullDates[entry],
    isDateGuessed: !input.date,
    verdict: days.at(-1)!.verdict,
    exitReason: h.exitReason ?? (marketSignal !== null ? 'MARKET' : (h.breach?.reason ?? null)),
    signalDate: dateOf(stopSignal ?? marketSignal),
    missedDate: dateOf(missedSignal),
    waitedDays: h.breach?.waited ?? 0,
    breachDate: h.breach && fullDates[breach.day],
    breachPrice: h.breach && toRaw(breach.stop),
    lastPrice,
    highPrice: toRaw(h.high),
    lossPrice: toRaw(startHolding(h.price).stop),
    stopPrice,
    stopBasis: stopBasis(h, chip.state, hasWarning),
    bufferPercent: round((1 - stopPrice / lastPrice) * 100, 1),
    profit: profitAt(input, lastPrice),
    hasDividend: jumpRatio(history, entry) === 1 && adjusts[entry] < adjusts[last] * 0.999,
    stopProfit: profitAt(input, stopPrice),
    chip: {
      state: chip.state,
      flowPercent: chip.flowPercent === null ? null : round(chip.flowPercent, 1),
      marginPercent: chip.marginPercent === null ? null : round(chip.marginPercent, 1),
      trailingPercent: trailingPercentOf(chip.state, hasWarning),
    },
    hasChipData: !!chips?.flow[input.code],
    hasRevenueData: !!revenue?.revenue[input.code],
    warnings,
    belowDays: plan?.market.belowDays ?? null,
    stopIfWarned: hasWarning ? null : raisedStop(trailingPercentOf(chip.state, true)),
    stopIfWeak: chip.state === 'WEAK' ? null : raisedStop(trailingPercentOf('WEAK', hasWarning)),
    recent: days.slice(-RECENT_DAYS).reverse(),
    notes: buildNotes(input, history, entry, entryPrice, data),
  };
}
