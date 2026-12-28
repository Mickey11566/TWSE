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
import { finishedBars } from './triple-signal';
import type { CheckupData, CheckupDay, CheckupInput, CheckupProfit, CheckupResult, CheckupShareChange, CheckupVerdict, CheckupWalk, CheckupWorseDate, ShareBasis } from '../models/checkup.model';
import type { DailyChip, PlanData } from '../models/plan.model';
import type { StockHistory } from '../models/triple-signal.model';

/** 結論由輕到重 */
const SEVERITY: CheckupVerdict[] = ['HOLD', 'WAIT', 'SELL', 'OVERDUE'];
const RECENT_DAYS = 5; // 列出最近幾天的結論
const MIN_HISTORY = 240; // 研究時只測過上市滿一年的股票
const THIN_AMOUNT = 10_000_000; // 日均成交額低於這個數字，研究時沒測過
export const MARKET_LATE_DAYS = 10; // 大盤弱那天沒賣，幾個交易日內還是該賣；再久就沒差，照出場價處理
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

/** 可能是哪幾天買的：有填日期就是那天（休市的算下一個交易日），沒填就是出現過這個均價的每一天，由舊到新 */
function possibleEntries(history: StockHistory, input: CheckupInput): number[] {
  const { fullDates, highs, lows } = history;
  if (input.date) return [fullDates.findIndex((d) => d >= input.date!)].filter((i) => i >= 0);
  return fullDates.flatMap((_, i) => {
    const price = entryPriceOf(input, history, i);
    return lows[i] <= price * 1.0005 && price <= highs[i] * 1.0005 ? [i] : [];
  });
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
 * 減資、分割前會停止交易一週以上，所以看隔了幾天來分辨；真的是減資、分割的（官方沒有紀錄），股數也跟著換算
 */
function keepRealMoves(history: StockHistory): StockHistory {
  const { closes, fullDates } = history;
  const daysBefore = (i: number) => (Date.parse(fullDates[i]) - Date.parse(fullDates[i - 1])) / 86_400_000;
  const isReal = (i: number, change: number) => change > 0.6 && change < 1.5 && daysBefore(i) < MIN_HALT_DAYS;
  const adjusts = [...history.adjusts];
  const shareCounts = closes.map((_, i) => history.shareCounts?.[i] ?? 1);
  let factor = 1;
  let count = 1;
  for (let i = closes.length - 1; i >= 0; i--) {
    adjusts[i] *= factor;
    shareCounts[i] *= count;
    const change = i > 0 ? leveledChange(history, i) : 1;
    if (change === 1) continue;
    if (isReal(i, change)) factor /= change;
    else count /= change;
  }
  return { ...history, adjusts, shareCounts };
}

/** 那天的 1 股，到現在變成幾股；沒有配股、減資、分割就是 1 */
const shareCountOf = ({ shareCounts }: StockHistory, i: number) => shareCounts?.[i] ?? 1;
/** 那天的 1 元均價，換算成現在的；減資退還的現金要先扣掉，和券商一樣 */
const toNow = (history: StockHistory, i: number, price: number) => price / shareCountOf(history, i) - (history.refunds?.[i] ?? 0);
const toThen = (history: StockHistory, i: number, price: number) => (price + (history.refunds?.[i] ?? 0)) * shareCountOf(history, i);
const isSameCount = (a: number, b: number) => Math.abs(a / b - 1) < 0.002;

/** 第 entry 天以後，最近一次股數改變是哪天；減資前會停止交易，寫恢復交易那天 */
function changedOn(history: StockHistory, entry: number): string {
  let day = history.fullDates.length - 1;
  // 今天才改變、還沒收盤：今天先拿掉了，剩下的每一天都是改變以前的
  if (history.unfinishedDate && !isSameCount(shareCountOf(history, day), 1)) return history.unfinishedDate;
  while (day > entry + 1 && isSameCount(shareCountOf(history, day - 1), shareCountOf(history, day))) day--;
  const date = history.fullDates[day];
  return history.actions?.shareChanges.find((d) => d >= date) ?? date;
}

/**
 * 均價和股數是配股、減資、分割「之前」還是「之後」的：看比較像買進那天的股價，還是換算以後的
 * 除權當天股價就掉下來，但新股要好幾週才入帳，這段時間券商庫存頁還是原本的數字；直接拿來比，會變成假的大賠
 */
function basisOf({ price, basis }: CheckupInput, history: StockHistory, entry: number): ShareBasis {
  if (isSameCount(shareCountOf(history, entry), 1)) return 'BEFORE';
  if (basis?.date === changedOn(history, entry)) return basis.kind; // 之後又配股過，就要重新判斷
  const then = history.closes[entry] / (history.priceRates?.[entry] ?? 1); // 買進那天真正的收盤價
  const distance = (p: number) => Math.abs(Math.log(p / then));
  return distance(toThen(history, entry, price)) < distance(price) ? 'AFTER' : 'BEFORE';
}

/** 均價換算成 history 裡那天的股價水準，才能和收盤價比 */
function entryPriceOf(input: CheckupInput, history: StockHistory, entry: number): number {
  const paid = basisOf(input, history, entry) === 'AFTER' ? toThen(history, entry, input.price) : input.price; // 當時付的價格
  return paid * (history.priceRates?.[entry] ?? 1);
}

/** 買進後配股、減資、分割過的：均價和股數換算成現在的；沒有就是 null */
function shareChangeOf(input: CheckupInput, history: StockHistory, entry: number): CheckupShareChange | null {
  const count = shareCountOf(history, entry);
  if (isSameCount(count, 1)) return null;
  const basis = basisOf(input, history, entry);
  const isBefore = basis === 'BEFORE';
  return {
    date: changedOn(history, entry),
    count: round(count, 3),
    refund: round((history.refunds?.[entry] ?? 0) * count),
    basis,
    price: round(isBefore ? toNow(history, entry, input.price) : input.price),
    shares: Math.round(isBefore ? input.shares * count : input.shares),
  };
}

/** 這天只有現金增資，沒有配股、減資；減資前會停止交易，要和停止前最後有成交的那天比 */
function isOnlyOffering({ fullDates, shareCounts, volumes }: StockHistory, date: string): boolean {
  const day = fullDates.findIndex((d) => d >= date);
  const before = volumes.map((v) => v > 0).lastIndexOf(true, day - 1);
  return !!shareCounts && day > 0 && before >= 0 && shareCounts[before] === shareCounts[day];
}

/** 買進後有沒有哪次減資也配息：一次一次看停牌前後，官方參考價比「只換股、退還現金」的低，就是還扣了股利 */
function isPaidAtCut({ closes, volumes, refunds, priceRates, shareCounts }: StockHistory, entry: number): boolean {
  if (!refunds || !priceRates || !shareCounts) return false;
  for (let day = entry + 1, before = entry; day < closes.length; day++) {
    if (!(volumes[day] > 0)) continue;
    const refund = (refunds[before] - refunds[day]) * shareCounts[before]; // 這次每股退還多少
    const previous = closes[before] / priceRates[before]; // 停止交易前的收盤價
    const reference = closes[before] / priceRates[day];
    if (refund > 0.005 && reference < (((previous - refund) * shareCounts[day]) / shareCounts[before]) * 0.995) return true;
    before = day;
  }
  return false;
}

/** 使用前要注意的事：日期是猜的、資料不夠新、規則沒測過這種股票等 */
function buildNotes(input: CheckupInput, history: StockHistory, entry: number, entryPrice: number, shares: number, { plan, chips, revenue }: CheckupData): string[] {
  const { fullDates, closes, highs, lows, volumes } = history;
  const dataDate = fullDates.at(-1)!;
  const volume = average(volumes.slice(-20));
  const amount = average(closes.map((c, i) => c * volumes[i]).slice(-20));
  const orderPercent = (shares / volume) * 100;
  const isTooOld = !!input.date && input.date < fullDates[0];
  const isOutOfRange = entryPrice < lows[entry] * 0.9 || entryPrice > highs[entry] * 1.1;
  /** 只有現金增資的：股價會少掉一部分，但手上的股數不會變 */
  const offeredOn = history.actions?.shareChanges.filter((date) => date > fullDates[entry] && isOnlyOffering(history, date)).at(-1);
  const exDate = history.actions?.next ?? '';
  const chipDate = chips?.flow[input.code] ? chips.weeks.at(-1)! : null;
  const then = history.priceRates?.[entry] ?? 1;
  const range = `${comma(round(lows[entry] / then))}～${comma(round(highs[entry] / then))}`; // 當時的股價，和券商的成交紀錄一樣
  const lastTraded = volumes.map((v) => v > 0).lastIndexOf(true); // 停止交易的股票，Yahoo 會每天照抄最後的價格
  const isStopped = volumes.length - 1 - lastTraded >= IDLE_DAYS;
  const notes: [boolean, string][] = [
    [!input.date, `沒填買進日期，先從最近一次出現過 ${comma(input.price)} 元的 ${fullDates[entry]} 開始算。日期會影響最高價和出場價，知道的話請填上。`],
    [isTooOld, `只抓得到 ${fullDates[0]} 以後的股價，從那天開始算。`],
    [isStopped, `${fullDates[lastTraded] ?? fullDates[0]} 以後就沒有成交，可能停止交易或太冷門。上面用的是那時候的價格，現在不一定賣得掉，請看券商或公司的公告。`],
    [!!history.isUnverified, '官方的收盤價或除權息讀不到，這次只用 Yahoo 的股價，出場價可能不準。請晚一點再檢查一次。'],
    [!!offeredOn, `買進後（${offeredOn}）公司現金增資，股價會少掉一部分，出場價已經跟著調低。沒有認購的話，均價和股數不用改。`],
    [!!history.isOpenMissing, '最新一天的開盤價還讀不到，先當作沒有收紅。請晚一點再檢查一次。'],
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

/**
 * 照操作單的規則走一遍；股價都換成還原股價，除息才不會被當成下跌
 * @param entry 哪一天買的
 */
function walk({ fullDates, opens, closes, adjusts }: StockHistory, entry: number, entryPrice: number, dailyChip: DailyChip[], hasWarning: boolean[], plan: PlanData | null): CheckupWalk {
  /** 那天大盤是不是在弱勢期間；最後一段還沒結束的，之後的日子也算 */
  const weakPeriodAt = (date: string) => plan?.market.weakPeriods?.find((p) => p.from <= date && (date <= p.to || p.to === plan.dataDate));
  // 最高收盤價從買進那天的收盤價開始算；均價可能比每一天的收盤價都高，不能當成最高收盤價
  const h = { ...startHolding(entryPrice * adjusts[entry]), high: 0 };
  let stopSignal: number | null = null; // 跌到出場價，而且等到收紅了
  let marketSignal: number | null = null; // 大盤弱，還在賠
  let missed: CheckupWalk['missed'] = null;
  let breach = { day: entry, stop: 0 };
  const days: CheckupDay[] = [];
  for (let i = entry; i < closes.length; i++) {
    const close = closes[i] * adjusts[i];
    // 該賣卻還抱著，後來漲回出場價之上：重新算續抱
    if (stopSignal !== null && !isAtOrBelow(close, h.stop)) {
      h.breach = null;
      h.exitReason = null;
      missed = { day: stopSignal, isLate: false };
      stopSignal = null;
    }
    const { stop } = h; // 今天要比的出場價；收盤後可能又提高
    // 大盤弱的那條下面另外算，因為使用者不一定當天就看到
    closeDay(h, { open: opens[i] * adjusts[i], close, chipState: dailyChip[i].state, hasWarning: hasWarning[i], isMarketExit: false });
    if (h.breach?.waited === 0) breach = { day: i, stop };
    if (h.exitReason) stopSignal ??= i;

    const weak = weakPeriodAt(fullDates[i]);
    const isLoss = isLosing(close, h.price);
    if (weak?.from === fullDates[i] && isLoss) marketSignal = i;
    if (stopSignal !== null) marketSignal = null; // 已經跌破出場價該賣了，看那個就好
    if (marketSignal !== null) {
      const isLate = i - marketSignal > MARKET_LATE_DAYS;
      if (!weak || !isLoss || isLate) {
        missed = { day: marketSignal, isLate: !!weak && isLoss };
        marketSignal = null;
      }
    }

    const signal = stopSignal ?? marketSignal;
    const verdict: CheckupVerdict = signal === i ? 'SELL' : signal !== null ? 'OVERDUE' : h.breach ? 'WAIT' : 'HOLD';
    days.push({ date: fullDates[i], close: round(closes[i]), stopPrice: round(h.stop / adjusts[i]), verdict });
  }
  return { h, days, breach, signal: stopSignal ?? marketSignal, isMarketSignal: stopSignal === null && marketSignal !== null, missed };
}

/** 沒填日期時從最近一次開始算；如果是更早買的，最高價不同，結論可能更糟：找出最糟的結論，和最近哪一天買會這樣 */
function worseDateOf(entries: number[], verdict: CheckupVerdict, dates: string[], verdictOf: (entry: number) => CheckupVerdict): CheckupWorseDate | null {
  const others = entries.slice(0, -1).reverse().map((entry) => ({ date: dates[entry], verdict: verdictOf(entry) }));
  const worst = Math.max(...others.map((o) => SEVERITY.indexOf(o.verdict)));
  return worst > SEVERITY.indexOf(verdict) ? others.find((o) => o.verdict === SEVERITY[worst])! : null;
}

/** @returns 健檢結果；沒辦法檢查時回傳原因 */
export function checkHolding(input: CheckupInput, allBars: StockHistory, data: CheckupData): CheckupResult | string {
  const { plan, chips, revenue } = data;
  const history = keepRealMoves(finishedBars(allBars));
  const { fullDates, closes, adjusts } = history;
  const last = closes.length - 1;
  const entries = possibleEntries(history, input);
  if (!entries.length) {
    return input.date
      ? `${input.date} 之後還沒有收盤價。今天才買的，等收盤後再檢查。`
      : `${fullDates[0]} 以後沒有出現過 ${comma(input.price)} 元。請確認均價，或填上第一次買進的日期。`;
  }
  const entry = entries.at(-1)!;

  const dailyChip = dailyChips(chips, input.code, history);
  const warningsAt = holdingWarnings(history, dailyRevenueGrowth(revenue, input.code, fullDates));
  const isWarned = closes.map((_, i) => warningsAt(i).length > 0);
  const walkFrom = (from: number) => walk(history, from, entryPriceOf(input, history, from), dailyChip, isWarned, plan);
  const { h, days, breach, signal, isMarketSignal, missed } = walkFrom(entry);

  const entryPrice = entryPriceOf(input, history, entry);
  const shareChange = shareChangeOf(input, history, entry);
  /** 現在的均價和股數，算賺賠用；配股、減資後要用換算過的 */
  const now = { price: shareChange?.price ?? input.price, shares: shareChange?.shares ?? input.shares };
  /** 官方沒有紀錄的減資、分割也算在還原係數裡，要扣掉才知道有沒有配息 */
  const leveledCount = shareCountOf(history, entry) / (allBars.shareCounts?.[entry] ?? 1);
  const { verdict } = days.at(-1)!;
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
    worseDate: worseDateOf(entries, verdict, fullDates, (from) => walkFrom(from).days.at(-1)!.verdict),
    verdict,
    exitReason: h.exitReason ?? (isMarketSignal ? 'MARKET' : (h.breach?.reason ?? null)),
    signalDate: signal === null ? null : fullDates[signal],
    missedDate: missed && fullDates[missed.day],
    isMissedLate: !!missed?.isLate,
    waitedDays: h.breach?.waited ?? 0,
    breachDate: h.breach && fullDates[breach.day],
    breachPrice: h.breach && toRaw(breach.stop),
    shareChange,
    priceNow: now.price,
    lastPrice,
    highPrice: toRaw(h.high),
    lossPrice: toRaw(startHolding(h.price).stop),
    stopPrice,
    stopBasis: stopBasis(h, chip.state, hasWarning),
    bufferPercent: round((1 - stopPrice / lastPrice) * 100, 1),
    profit: profitAt(now, lastPrice),
    hasDividend: isPaidAtCut(history, entry) || adjusts[entry] * leveledCount < adjusts[last] * 0.999,
    stopProfit: profitAt(now, stopPrice),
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
    notes: buildNotes(input, history, entry, entryPrice, now.shares, data),
  };
}
