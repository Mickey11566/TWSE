import { checkHolding, profitAt } from './checkup';
import type { CheckupData, CheckupInput, CheckupResult } from '../models/checkup.model';
import type { PlanData } from '../models/plan.model';
import type { StockHistory } from '../models/triple-signal.model';

/** 平日的日期 YYYY/MM/DD */
function weekdays(count: number, from = Date.UTC(2025, 0, 1)): string[] {
  const dates: string[] = [];
  for (let day = from; dates.length < count; day += 86_400_000) {
    const date = new Date(day);
    if (date.getUTCDay() % 6) dates.push(date.toISOString().slice(0, 10).replaceAll('-', '/'));
  }
  return dates;
}

const PAST = 300; // 買進前先有這麼多天、一直是 100 元
const RED = 0.999; // 開盤比收盤低一點：收紅
const BLACK = 1.001; // 開盤比收盤高一點：收黑
const DATES = weekdays(PAST + 60);
const ENTRY_DATE = DATES[PAST - 1];

/**
 * 買進那天收盤 100 元，之後每天的收盤價照 closes；預設每天收黑
 * @param redDays 第幾天收紅（從買進隔天算 0）
 */
function history(closes: number[], { redDays = [] as number[], adjusts = [] as number[], isUnfinished = false, more = {} as Partial<StockHistory> } = {}): StockHistory {
  const all = [...new Array(PAST).fill(100), ...closes];
  const opens = all.map((c, i) => c * (redDays.includes(i - PAST) ? RED : BLACK));
  return {
    closes: all,
    opens,
    highs: all.map((c, i) => Math.max(c, opens[i])),
    lows: all.map((c, i) => Math.min(c, opens[i])),
    dates: [],
    fullDates: DATES.slice(0, all.length),
    volumes: all.map(() => 1_000_000),
    adjusts: all.map((_, i) => adjusts[i - PAST] ?? adjusts.at(0) ?? 1),
    volatility: all.map(() => 3),
    startIndex: 0,
    isUnfinished,
    ...more,
  };
}

const input = (more: Partial<CheckupInput> = {}): CheckupInput => ({ code: '1519', name: '華城', market: 'TWSE', price: 100, shares: 1000, date: ENTRY_DATE, ...more });
/** 大盤資料；weakFrom 是連續在季線下滿 10 天那天 */
const market = (bars: StockHistory, belowDays = 0, weakFrom?: string, weakTo?: string): CheckupData => {
  const dataDate = bars.fullDates.at(-1)!;
  return {
    plan: { dataDate, market: { close: 1, average: 1, isUp: !belowDays, belowDays, weakPeriods: weakFrom ? [{ from: weakFrom, to: weakTo ?? dataDate }] : [] } } as unknown as PlanData,
    chips: null,
    revenue: null,
  };
};
const check = (bars: StockHistory, more: Partial<CheckupInput> = {}, data = market(bars)) => checkHolding(input(more), bars, data) as CheckupResult;

describe('持股健檢：結論', () => {
  it('收盤在出場價上：續抱；出場價是均價 × 0.9 和最高收盤價 × 0.85 裡較高的', () => {
    const flat = check(history([101, 99]));
    expect([flat.verdict, flat.lossPrice, flat.stopPrice, flat.stopBasis]).toEqual(['HOLD', 90, 90, 'STOP']);
    const up = check(history([120, 150, 140]));
    expect([up.verdict, up.highPrice, up.stopPrice, up.stopBasis]).toEqual(['HOLD', 150, 127.5, 'TRAILING']);
    expect(up.bufferPercent).toBe(8.9);
  });

  it('跌破那天先等收紅；收紅那天的結論是隔天開盤賣', () => {
    const waiting = check(history([95, 89]));
    expect([waiting.verdict, waiting.waitedDays, waiting.exitReason, waiting.signalDate]).toEqual(['WAIT', 0, 'STOP', null]);
    const red = check(history([95, 89, 88], { redDays: [2] }));
    expect([red.verdict, red.exitReason, red.signalDate]).toEqual(['SELL', 'STOP', red.dataDate]);
  });

  it('記下哪天跌到出場價、那天的出場價；等收紅時漲回出場價上面，一樣繼續等', () => {
    // 剛好等於 90 也算跌到；隔天收黑但漲回 91
    const waiting = check(history([95, 90, 91]));
    expect([waiting.verdict, waiting.lastPrice, waiting.stopPrice, waiting.waitedDays]).toEqual(['WAIT', 91, 90, 1]);
    expect([waiting.breachDate, waiting.breachPrice]).toEqual([DATES[PAST + 1], 90]);
    expect(check(history([95, 90, 91, 92], { redDays: [3] })).verdict).toBe('SELL');
    const flat = check(history([95]));
    expect([flat.breachDate, flat.breachPrice]).toEqual([null, null]);
    // 重新算續抱以後又跌破：記的是最近那一次
    const again = check(history([89, 88, 95, 89], { redDays: [1] }));
    expect([again.verdict, again.breachDate]).toEqual(['WAIT', DATES[PAST + 3]]);
  });

  it('一直沒收紅，等滿 5 個交易日也要賣', () => {
    expect(check(history([89, 88, 87, 86, 85])).verdict).toBe('WAIT');
    expect(check(history([89, 88, 87, 86, 85, 84])).verdict).toBe('SELL');
  });

  it('大漲後從最高點回落 15%：原因是停利，不是停損', () => {
    const r = check(history([120, 140, 118, 117], { redDays: [3] }));
    expect([r.verdict, r.exitReason, r.stopPrice, r.highPrice]).toEqual(['SELL', 'TRAILING', 119, 140]);
  });

  it('早就該賣還抱著：還在出場價下就叫他賣，並說是哪一天；漲回出場價上就重新算續抱', () => {
    const late = check(history([89, 88, 87, 86], { redDays: [1] }));
    expect([late.verdict, late.signalDate]).toEqual(['OVERDUE', DATES[PAST + 1]]);
    const back = check(history([89, 88, 95, 96], { redDays: [1] }));
    expect([back.verdict, back.missedDate, back.stopPrice]).toEqual(['HOLD', DATES[PAST + 1], 90]);
    // 之後又跌破，要重新等收紅
    expect(check(history([89, 88, 95, 89], { redDays: [1] })).verdict).toBe('WAIT');
  });

  it('大盤在季線下滿 10 天那天還在賠：隔天賣，10 天內沒賣也還是該賣；賺錢的續抱', () => {
    const losing = (days: number) => history(new Array(days).fill(95));
    const from = DATES[PAST + 1];
    const verdict = (days: number) => check(losing(days), {}, market(losing(days), 9 + days, from)).verdict;
    expect([1, 2, 3, 12, 13].map(verdict)).toEqual(['HOLD', 'SELL', 'OVERDUE', 'OVERDUE', 'HOLD']);
    expect(check(losing(2), {}, market(losing(2), 10, from)).exitReason).toBe('MARKET');

    const winning = history([105, 105]);
    expect(check(winning, {}, market(winning, 10, from)).verdict).toBe('HOLD');
    // 漏賣後漲回均價以上，或大盤站回季線，就不算了
    const back = history([95, 95, 101]);
    expect(check(back, {}, market(back, 11, from)).verdict).toBe('HOLD');
    expect(check(losing(4), {}, market(losing(4), 0, from, DATES[PAST + 2])).verdict).toBe('HOLD');
  });

  it('已經跌破出場價該賣，又碰到大盤弱：看出場價那個，日期不會互相蓋掉', () => {
    const bars = history([89, 88, 87, 87], { redDays: [1] });
    const r = check(bars, {}, market(bars, 11, DATES[PAST + 2]));
    expect([r.verdict, r.exitReason, r.signalDate, r.missedDate]).toEqual(['OVERDUE', 'STOP', DATES[PAST + 1], null]);
  });

  it('大盤資料還沒更新到最新一天時，最後一段弱勢期間當作還沒結束', () => {
    const bars = history([95, 95, 95]);
    const data = market(bars, 11, DATES[PAST + 1], DATES[PAST + 1]);
    data.plan!.dataDate = DATES[PAST + 1];
    const r = check(bars, {}, data);
    expect(r.verdict).toBe('OVERDUE');
    expect(r.notes.join()).toContain('晚上 7 點左右會更新');
  });

  it('列出最近 5 天每天的結論，新的在前面，看得出怎麼變的', () => {
    const r = check(history([120, 110, 101, 100, 99, 98], { redDays: [4] }));
    expect(r.recent.map((d) => [d.close, d.stopPrice, d.verdict])).toEqual([[98, 102, 'OVERDUE'], [99, 102, 'SELL'], [100, 102, 'WAIT'], [101, 102, 'WAIT'], [110, 102, 'HOLD']]);
  });
});

describe('持股健檢：買進後配股、減資、分割', () => {
  /** 買進時 300 元；第 2 天起 1 股變 3 股，股價變成三分之一。以前的股價已經換算成現在的水準（100 元） */
  const bars = (closes = [100, 105, 104]) => {
    const past = PAST + 1; // 前面這些天的 1 股是現在的 3 股
    const list = <T>(before: T, after: T) => Array.from({ length: PAST + closes.length }, (_, i) => (i < past ? before : after));
    return history(closes, { more: { shareCounts: list(3, 1), priceRates: list(1 / 3, 1), actions: { shareChanges: [DATES[past]], next: null } } });
  };

  it('新股還沒入帳、照原本的均價和股數輸入：自動換算，不會變成假的大賠', () => {
    const r = check(bars(), { price: 300, shares: 1000 });
    expect([r.verdict, r.lossPrice, r.highPrice, r.priceNow]).toEqual(['HOLD', 90, 105, 100]);
    expect(r.shareChange).toEqual({ date: DATES[PAST + 1], count: 3, refund: 0, basis: 'BEFORE', price: 100, shares: 3000 });
    expect(r.profit).toEqual(profitAt({ price: 100, shares: 3000 }, 104));
  });

  it('券商已經換算過的：直接用，結論一樣', () => {
    const r = check(bars(), { price: 100, shares: 3000 });
    expect([r.verdict, r.lossPrice, r.shareChange!.basis, r.profit]).toEqual(['HOLD', 90, 'AFTER', profitAt({ price: 100, shares: 3000 }, 104)]);
  });

  it('使用者說判斷錯了就照他說的；之後又配股過，要重新判斷', () => {
    const basis = { kind: 'AFTER' as const, date: DATES[PAST + 1] };
    expect(check(bars(), { price: 300, shares: 1000, basis }).profit.percent).toBeLessThan(-60);
    expect(check(bars(), { price: 300, shares: 1000, basis: { ...basis, date: '2020/01/01' } }).shareChange!.basis).toBe('BEFORE');
  });

  it('今天才分割、還沒收盤：今天的股價先不看，但要寫今天的日期，不是買進隔天', () => {
    const today = PAST + 3;
    const before = <T>(old: T, now: T) => Array.from({ length: today + 1 }, (_, i) => (i < today ? old : now));
    const more = { shareCounts: before(3, 1), priceRates: before(1 / 3, 1), actions: { shareChanges: [], next: null } }; // 官方的紀錄晚上才有
    const r = check(history([100, 105, 104, 90], { isUnfinished: true, more }), { price: 300, shares: 1000 });
    expect(r.dataDate).toBe(DATES[today - 1]);
    expect(r.shareChange).toEqual({ date: DATES[today], count: 3, refund: 0, basis: 'BEFORE', price: 100, shares: 3000 });
  });

  it('沒填日期：用原本的均價也找得到是哪天買的', () => {
    const r = check(bars(), { price: 300, shares: 1000, date: null });
    expect([r.entryDate, r.verdict]).toEqual([DATES[PAST], 'HOLD']);
  });

  it('現金減資：股數變少，退還的現金從均價扣掉，和券商一樣', () => {
    // 100 元買 1000 股；10 股換 9 股、每股退 20 元，參考價是 (100 - 20) ÷ 0.9 = 88.89 元
    const list = <T>(before: T, after: T) => Array.from({ length: PAST + 3 }, (_, i) => (i < PAST + 1 ? before : after));
    const volumes = Array.from({ length: PAST + 3 }, (_, i) => (i === PAST + 1 ? 0 : 1_000_000)); // 減資前一天停止交易
    const more = { volumes, shareCounts: list(0.9, 1), refunds: list(20 / 0.9, 0), priceRates: list(80 / 90, 1), actions: { shareChanges: [DATES[PAST + 2]], next: null } };
    const cut = history([88.89, 88.89, 91], { more });
    const r = check({ ...cut, closes: cut.closes.map((c) => (c === 100 ? 88.89 : c)) }, { price: 100 });
    expect(r.shareChange).toEqual({ date: DATES[PAST + 2], count: 0.9, refund: 20, basis: 'BEFORE', price: 88.89, shares: 900 });
    expect(r.profit).toEqual(profitAt({ price: 88.89, shares: 900 }, 91));
    expect(r.notes.join()).not.toContain('現金增資');
    expect(r.hasDividend).toBeFalse();
    // 減資那天也配息 1 元：參考價是 (100 - 20 - 1) ÷ 0.9 = 87.78，損益要註明不含股利
    const paid = { ...cut, priceRates: list(79 / 90, 1), closes: cut.closes.map((c) => (c === 100 ? 87.78 : c)) };
    expect(check(paid, { price: 100 }).hasDividend).toBeTrue();
    // 照券商換算後的輸入：不會再換一次
    const after = check({ ...cut, closes: cut.closes.map((c) => (c === 100 ? 88.89 : c)) }, { price: 88.89, shares: 900 });
    expect([after.shareChange!.basis, after.profit]).toEqual(['AFTER', r.profit]);
  });

  it('只有現金增資的：股數不變，均價照原本的算賺賠，出場價跟著股價調低', () => {
    const list = <T>(before: T, after: T) => Array.from({ length: PAST + 3 }, (_, i) => (i < PAST + 1 ? before : after));
    // 買進時 125 元，現金增資讓以前的股價都變成八成（100 元）
    const r = check(history([100, 100, 101], { more: { shareCounts: list(1, 1), priceRates: list(0.8, 1), actions: { shareChanges: [DATES[PAST + 1]], next: null } } }), { price: 125 });
    expect([r.shareChange, r.lossPrice, r.verdict]).toEqual([null, 90, 'HOLD']);
    expect(r.profit).toEqual(profitAt({ price: 125, shares: 1000 }, 101));
    expect(r.notes.join()).toContain('公司現金增資');
  });
});

describe('持股健檢：日期、最高價、開盤價', () => {
  it('沒填日期會從最近一次開始算；更早買的結論比較糟，就寫出是哪一天', () => {
    // 100 元買，漲到 150 又跌回 100：真的是一開始買的，早就該賣；當作今天才買的是續抱
    const bars = history([150, 150, 126, 125, 100], { redDays: [3] });
    expect(check(bars).verdict).toBe('OVERDUE'); // 126 跌破 127.5、125 收紅，那天之後就該賣了
    const guessed = check(bars, { date: null });
    expect([guessed.verdict, guessed.entryDate, guessed.worseDate]).toEqual(['HOLD', DATES[PAST + 4], { date: DATES[PAST - 1], verdict: 'OVERDUE' }]);
    // 稍早買的（第 4 天）只是在等收紅，更早買的早就該賣：寫最糟的那個
    const steps = history([150, 125, 126, 100, 120, 101, 100], { redDays: [2] });
    expect(check(steps, { date: DATES[PAST + 3] }).verdict).toBe('WAIT');
    expect(check(steps, { date: null }).worseDate).toEqual({ date: DATES[PAST - 1], verdict: 'OVERDUE' });
    expect(check(history([101, 102]), { date: null, price: 100 }).worseDate).toBeNull();
  });

  it('均價比每天的收盤價都高：最高收盤價是真的收盤價，不是均價', () => {
    const r = check(history([98, 97, 96]), { price: 104 });
    expect([r.highPrice, r.lossPrice]).toEqual([100, 93.6]);
  });

  it('最新一天沒有開盤價：先當作沒有收紅，並提醒', () => {
    const r = check(history([95, 89, 88], { more: { isOpenMissing: true } }));
    expect(r.verdict).toBe('WAIT');
    expect(r.notes.join()).toContain('最新一天的開盤價還讀不到');
  });
});

describe('持股健檢：市場變了，結論跟著變', () => {
  it('同一筆庫存，只多一天的股價，結論就會從續抱變成等收紅、再變成該賣', () => {
    const closes = [120, 130, 111, 110, 109];
    const verdicts = closes.map((_, i) => check(history(closes.slice(0, i + 1), { redDays: [4] })).verdict);
    expect(verdicts).toEqual(['HOLD', 'HOLD', 'HOLD', 'WAIT', 'SELL']);
  });

  it('營收轉弱、法人大賣，出場價會提高', () => {
    const bars = history([150, 150, 150]);
    const weeks = bars.fullDates.filter((d) => new Date(d).getDay() === 5);
    const months = ['2024/01', '2024/02', '2024/03', '2024/04', '2024/05', '2024/06', '2024/07', '2024/08', '2024/09', '2024/10', '2024/11', '2024/12', '2025/01', '2025/02', '2025/03', '2025/04', '2025/05', '2025/06', '2025/07', '2025/08', '2025/09', '2025/10', '2025/11', '2025/12', '2026/01', '2026/02', '2026/03'];
    const data = (lots: number, now: number): CheckupData => ({
      ...market(bars),
      chips: { weeks, flow: { 1519: weeks.map(() => lots) }, margin: { 1519: weeks.map(() => 100) } },
      revenue: { months, revenue: { 1519: months.map((m) => (m < '2025/06' ? 100 : now)) } },
    });
    const stopOf = (d: CheckupData) => check(bars, {}, d).stopPrice;
    expect(stopOf(data(0, 110))).toBe(127.5); // 普通：150 × 0.85
    expect(stopOf(data(0, 90))).toBe(135); // 營收年減：150 × 0.9
    expect(stopOf(data(-500, 110))).toBe(135); // 籌碼偏弱：150 × 0.9
    expect(stopOf(data(500, 110))).toBe(123); // 籌碼偏強：150 × 0.82

    expect(check(bars, {}, data(0, 110)).notes.join()).not.toContain('籌碼');
    const old = data(0, 110);
    old.chips!.weeks = weeks.map((_, i) => weeks[Math.max(0, i - 4)]); // 慢了 4 週
    expect(check(bars, {}, old).notes.join()).toContain('超過兩週沒更新');

    const normal = check(bars, {}, data(0, 110));
    expect([normal.hasChipData, normal.stopIfWarned, normal.stopIfWeak]).toEqual([true, 135, 135]);
    expect(check(bars, {}, data(0, 90)).warnings[0].type).toBe('REVENUE');
    expect(check(bars, {}, data(0, 90)).stopIfWarned).toBeNull();
  });
});

describe('持股健檢：日期、價格和資料的例外', () => {
  it('買進日是假日，從下一個交易日算；今天才買、還沒收盤就先不檢查', () => {
    const bars = history([101, 102]);
    expect(check(bars, { date: '2025/01/04' }).entryDate).toBe('2025/01/06');
    expect(checkHolding(input({ date: '2027/01/01' }), bars, market(bars))).toContain('等收盤後再檢查');
    // 最後一根沒有成交量、價格照抄前一天：Yahoo 還沒更新好，看到前一天為止
    const copied = history([101, 101]);
    copied.volumes[copied.volumes.length - 1] = 0;
    expect(check(copied).dataDate).toBe(DATES[PAST]);
    // 本來就常常沒成交的股票，那天是真的沒有人買賣，照樣算
    copied.volumes[copied.volumes.length - 5] = 0;
    expect(check(copied).dataDate).toBe(DATES[PAST + 1]);
    // 最後一根還在盤中：不看它，今天買的也還不能檢查
    const live = history([101, 80], { isUnfinished: true });
    expect([check(live).verdict, check(live).dataDate]).toEqual(['HOLD', DATES[PAST]]);
    expect(checkHolding(input({ date: DATES[PAST + 1] }), live, market(live))).toContain('等收盤後再檢查');
  });

  it('剛收盤半小時內，Yahoo 的收盤價可能還沒到齊，先不看今天', () => {
    const bars = history([101, 80]);
    const today = Date.parse(`${DATES[PAST + 1].replaceAll('/', '-')}T00:00:00+08:00`);
    const dateAt = (hour: number) => {
      jasmine.clock().install().mockDate(new Date(today + hour * 3_600_000));
      const { dataDate } = check(bars);
      jasmine.clock().uninstall();
      return dataDate;
    };
    expect([13.7, 14.1].map(dateAt)).toEqual([DATES[PAST], DATES[PAST + 1]]);
  });

  it('沒填日期：從最近一次出現過這個均價的那天算，並提醒是推算的', () => {
    const bars = history([110, 120, 110, 130]);
    const r = check(bars, { price: 110, date: null });
    expect([r.entryDate, r.isDateGuessed]).toEqual([DATES[PAST + 2], true]);
    expect(r.notes[0]).toContain('沒填買進日期');
    expect(checkHolding(input({ price: 500, date: null }), bars, market(bars))).toContain('沒有出現過 500 元');
  });

  it('現金增資、除權息前後說清楚不是下跌；官方資料讀不到也會提醒', () => {
    const bars = history([101, 102]);
    const notes = (actions: StockHistory['actions']) => check({ ...bars, actions }).notes.join('\n');
    expect(notes({ shareChanges: [DATES[PAST]], next: null })).toContain(`買進後（${DATES[PAST]}）公司現金增資`);
    expect(notes({ shareChanges: [DATES[PAST - 5]], next: null })).not.toContain('現金增資'); // 買進以前的不用提醒
    expect(notes({ shareChanges: [], next: '2099/01/05' })).toContain('2099/01/05 除權息：那天股價會少掉股利的部分');
    expect(notes({ shareChanges: [], next: DATES[PAST + 1] })).toContain('出場價可能不準');
    expect(check({ ...bars, isUnverified: true }).notes.join('\n')).toContain('官方的收盤價或除權息讀不到');
  });

  it('配息不會被當成下跌：停損價跟著扣掉股利', () => {
    // 買進後配息 10 元：之前的股價要乘 0.9 才能和現在比
    const adjusts = [0.9, 1, 1];
    const bars = history([100, 90, 89], { adjusts });
    bars.adjusts = bars.closes.map((_, i) => (i <= PAST ? 0.9 : 1));
    const r = check(bars);
    expect([r.verdict, r.lossPrice]).toEqual(['HOLD', 81]);
  });

  it('買進後減資、官方沒有紀錄（股價一次跳成 2 倍）：均價填減資前還是減資後的都算得對', () => {
    // 減資前 100 元，減資後 200 元；parseYahooChart 會把以前的股價乘 2，當作沒有漲跌
    const bars = history([100, 200, 202, 198]);
    bars.adjusts = bars.closes.map((_, i) => (i <= PAST ? 2 : 1));
    const r = check(bars, { price: 200, shares: 500 });
    expect([r.verdict, r.lossPrice, r.stopPrice, r.highPrice]).toEqual(['HOLD', 180, 180, 202]);
    expect(r.shareChange).toEqual({ date: DATES[PAST + 1], count: 0.5, refund: 0, basis: 'AFTER', price: 200, shares: 500 });
    expect(r.notes.join()).not.toContain('和均價差很多');
    const before = check(bars, { price: 100, shares: 1000 }); // 填減資前的，換算以後完全一樣
    expect([before.stopPrice, before.profit, before.shareChange!.basis]).toEqual([180, r.profit, 'BEFORE']);
  });

  it('連續跌停好幾天沒成交，一次跌 19%：是真的虧損，不能當成減資抹平', () => {
    // parseYahooChart 看到一天跌超過 11.5%，會把以前的股價乘 0.81，當作沒有漲跌
    const bars = history([100, 81, 80]);
    bars.adjusts = bars.closes.map((_, i) => (i <= PAST ? 0.81 : 1));
    const r = check(bars);
    expect([r.verdict, r.exitReason, r.lossPrice, r.highPrice]).toEqual(['WAIT', 'STOP', 90, 100]);
    expect(r.shareChange).toBeNull();

    // 停止交易一週以上才恢復的，當作減資或分割
    const halted = { ...bars, fullDates: bars.fullDates.map((d, i) => (i > PAST ? DATES[i + 10] : d)) };
    expect([check(halted).verdict, check(halted).lossPrice]).toEqual(['HOLD', 72.9]);
    expect(check(halted).shareChange!.count).toBeCloseTo(1 / 0.81, 3);
  });

  it('均價和那天股價差很多、上市不到一年、冷門股、股數太大，都會提醒', () => {
    const bars = history([101]);
    expect(check(bars, { price: 60 }).notes.join()).toContain('和均價差很多');
    expect(check(bars, { shares: 50_000 }).notes.join()).toContain('你的股數是平均一天成交量的 5%');
    const cold = { ...bars, volumes: bars.volumes.map(() => 10_000) };
    expect(check(cold, { shares: 10 }).notes.join()).toContain('平均一天只成交約 100 萬元');
    const fresh = Object.fromEntries(Object.entries(bars).map(([k, v]) => [k, Array.isArray(v) ? v.slice(-100) : v])) as unknown as StockHistory;
    expect(check(fresh).notes.join()).toContain('上市不到一年');
    // 停止交易的股票，Yahoo 每天照抄最後的價格、成交量是 0
    const stopped = (days: number) => ({ ...bars, volumes: bars.volumes.map((v, i, all) => (i >= all.length - days ? 0 : v)) });
    expect(check(stopped(4)).notes.join()).toContain(`${bars.fullDates.at(-5)} 以後就沒有成交，可能停止交易`);
    expect(check(stopped(2)).notes.join()).not.toContain('以後就沒有成交');
    expect(check(stopped(30)).notes.join()).not.toMatch(/Infinity|平均一天/); // 都沒有成交，平均成交量沒有意義
  });

  it('讀不到大盤和籌碼時照樣能檢查，並說明哪幾項沒看', () => {
    const r = check(history([101]), {}, { plan: null, chips: null, revenue: null });
    expect([r.verdict, r.belowDays, r.hasChipData, r.hasRevenueData, r.chip.state]).toEqual(['HOLD', null, false, false, 'NORMAL']);
    for (const text of ['讀不到大盤資料', '讀不到這檔的籌碼資料', '警訊只看股價']) expect(r.notes.join()).toContain(text);
  });

  it('損益扣掉買賣手續費和證交稅', () => {
    // 買 100,142.5，賣 120,000 − 171 − 360 ＝ 119,469
    expect(profitAt({ price: 100, shares: 1000 }, 120)).toEqual({ amount: 19_327, percent: 19.3 });
  });
});
