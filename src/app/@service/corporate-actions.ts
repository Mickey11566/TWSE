/**
 * 除權息、減資、變更面額：Yahoo 的還原股價常常算錯，用官方公布的參考價改成對的（純函式）
 *
 * Yahoo 的錯都會變成假的漲跌，讓人以為跌破出場價：
 * 1. 漏掉配息：前一天剛好沒有資料時一定會漏（2025/08/04 那天除息的全部漏掉）
 * 2. 現金減資：退還的現金扣在停止交易的第一天，恢復交易那天變成大跌（中環 2026/10/12 實際 +0.2%，Yahoo 是 -10.8%）
 * 3. 現金增資：只換算除權前幾天的股價，更早的沒有換算，中間就多一個假的下跌（正達 2026/07/07 實際 -1.9%，Yahoo 是 -7.9%）
 * 4. 多出不存在的配息：0050 在 2022/08/02 多扣 0.2%
 *
 * 每日排程和網頁共用；Node 會直接執行這個檔，所以不要 import Angular
 */
import { taipeiDay } from './triple-signal.ts';
import type { ActionDates, CorporateActions, ShareChange } from '../models/corporate-action.model';

type Prices = (number | null)[];
interface Bars {
  dates: string[];
  closes: Prices;
  volumes: Prices;
  /** 開高低收 */
  all: Prices[];
  /** 還原係數（還原價 ÷ 收盤價）；沒有股價的日子是 null */
  rates: Prices;
  /** 當時的股價乘上這個，就是現在的水準；成交量乘上這個，就是當時實際的股數（volumes 會因為後來的配股、減資換算過） */
  shareRates: number[];
  /** 那天的 1 股是現在的幾股；現金增資要另外出錢認購，手上的股數不會變，所以不算 */
  shareCounts: number[];
  /** 那天以後減資退還的現金，換成現在每股幾元；券商會從均價扣掉 */
  refunds: number[];
}

/** Yahoo 換算超過這個比例，才看是不是只換算了一段 */
const MIN_SCALE = 0.0003;
/** Yahoo 的還原價每次抓會差千萬分之幾；小於這個比例的變化不是配息 */
const NOISE = 1e-5;
/** 現金增資時，Yahoo 只換算除權前幾天；實測最多 9 個交易日，往前找這麼多天 */
const SEGMENT_DAYS = 20;
/** 一天最多漲停 10%；四捨五入會多一點 */
const MAX_RISE = 1.105;
/** 除權那天也配現金的話，現金占股價的比例不會超過這個數字；超過是 Yahoo 算錯 */
const MAX_CASH = 0.15;
/** 參考價四捨五入到分，算出來的配股差這麼多以內就是沒有配股 */
const SAME_SHARES = 0.003;

/** 格式對不對；不對的當作沒有，不然股價會整個讀不出來 */
export const isActions = (data: any): data is CorporateActions =>
  ['through', 'cash', 'rights', 'resized', 'upcoming'].every((key) => !!data?.[key]);

/** 那天股數有沒有變；參考價和之前的收盤價相同，代表沒變，只是用來核對 Yahoo */
export function isResized(code: string, date: string, { rights, resized }: Pick<CorporateActions, 'rights' | 'resized'>): boolean {
  return [rights, resized].some((list) => {
    const change = list[date]?.[code];
    return !!change && change[0] !== change[2];
  });
}

/** 這檔哪幾天股數變過、下一次除權息是哪天 */
export function actionDates(code: string, actions: CorporateActions | null): ActionDates {
  if (!actions) return { shareChanges: [], next: null };
  const { rights, resized, upcoming } = actions;
  return {
    shareChanges: [...new Set([rights, resized].flatMap(Object.keys))].filter((date) => isResized(code, date, actions)).sort(),
    next: Object.keys(upcoming).filter((date) => upcoming[date].includes(code)).sort()[0] ?? null,
  };
}

/** 股價的最小單位；官方的股價一定是它的倍數，被 Yahoo 換算過的通常不是 */
const tickOf = (price: number) => (price < 10 ? 0.01 : price < 50 ? 0.05 : price < 100 ? 0.1 : price < 500 ? 0.5 : price < 1000 ? 1 : 5);
export function isOnTick(price: number): boolean {
  const units = price / tickOf(price);
  return Math.abs(units - Math.round(units)) < 0.005;
}

/** 第 from～to 天（含）的開高低收全部乘上 factor；成交量除以 factor，成交金額才不會變 */
function scale({ all, volumes }: Bars, from: number, to: number, factor: number): void {
  for (let i = from; i <= to; i++) {
    for (const list of all) if (list[i]) list[i] = list[i]! * factor;
    if (volumes[i]) volumes[i] = volumes[i]! / factor;
  }
}

/**
 * Yahoo 是不是只換算了除權前幾天的股價：從 last 往前找，哪一天開始是換算過的
 * @param later 之後其他除權、減資造成的倍數
 * @param own 這次除權 Yahoo 換算的倍數
 * @returns 第一個換算過的日子；整段都換算過就是 0
 */
function segmentStart({ closes, all }: Bars, last: number, later: number, own: number): number {
  let newer = closes[last]! / later / own;
  let start = last;
  for (let i = last - 1, seen = 0; i >= 0 && seen < SEGMENT_DAYS; i--) {
    if (!(closes[i]! > 0)) continue;
    seen++;
    /** 那天的開高低收，有幾個剛好是最小單位的倍數 */
    const onTick = (factor: number) => all.filter((list) => isOnTick(list[i]! / factor)).length;
    const [raw, scaled] = [onTick(later), onTick(later * own)];
    // 兩種都說得通時，選和後一天比較接近的
    const gap = (factor: number) => Math.abs(closes[i]! / factor / newer - 1);
    if (raw > scaled || (raw === scaled && gap(later) < gap(later * own))) return start;
    newer = closes[i]! / later / own;
    start = i;
  }
  return 0;
}

/**
 * 股數有變的那天：以前的股價改成「官方參考價 ÷ 除權前收盤價」倍
 * @returns [之前最後一個交易日, 當天, 那天配現金讓股價變成幾倍]；沒辦法核對時是 null
 */
function fixShareChange(bars: Bars, date: string, [previous, close, reference, afterDividend, dividend, exchange]: ShareChange, isRights: boolean): [number, number, number] | null {
  const { dates, closes, volumes, rates } = bars;
  const day = dates.indexOf(date);
  // 沒有成交量的是照抄前一天的價格，不能拿來核對
  const isTraded = (i: number) => closes[i]! > 0 && volumes[i]! > 0;
  let before = day - 1;
  while (before >= 0 && !isTraded(before)) before--;
  if (before < 0 || !isTraded(day)) return null;

  // 除權那天也配現金的，現金的部分留在還原係數；減資退還的現金，券商會直接從均價扣掉，所以算在股價裡
  const cash = dividend == null ? rates[before]! / rates[day]! : 1 - dividend / previous;
  const cashFactor = isRights && cash < 1 - NOISE && cash > 1 - MAX_CASH ? cash : 1;
  // 現金增資比例很大時，市場不會跌到官方參考價：漲超過漲停，代表那天的基準沒有扣掉現金增資
  const base = close / reference > MAX_RISE ? (afterDividend ?? reference) : reference;
  const official = base / previous / cashFactor;

  /** 之後其他除權、減資，Yahoo 把這天的股價變成幾倍 */
  const later = closes[day]! / close;
  /** 這一次 Yahoo 把以前的股價變成幾倍 */
  let own = closes[before]! / previous / later;
  if (isRights && before < day - 1) {
    own = Math.abs(own - 1) < Math.abs(own - official) ? 1 : official; // Yahoo 缺了前一天，算出來的混到別天的漲跌：只看有沒有換算
  } else if (isRights && Math.abs(own - 1) > MIN_SCALE) {
    const start = segmentStart(bars, before, later, own);
    if (start > 0) {
      scale(bars, start, before, 1 / own);
      own = 1;
    }
  }
  // 只扣股利的參考價，和扣掉現金以後的股價比，就是配股讓 1 股變成幾股；減資用官方公布的
  const [shares, refund] = exchange ?? [Number(((previous * cashFactor) / (afterDividend ?? reference)).toFixed(3)), 0];
  // 除權只會讓股數變多；算出來變少的，是現金增資的認購價比市價高
  const isChanged = isRights ? shares > 1 + SAME_SHARES : Math.abs(shares - 1) > SAME_SHARES;
  for (let i = 0; i <= before; i++) {
    bars.shareRates[i] *= official;
    if (!isChanged) continue;
    bars.refunds[i] += refund / (shares * bars.shareCounts[i]);
    bars.shareCounts[i] *= shares;
  }
  scale(bars, 0, before, official / own); // 一律照官方的，Yahoo 常常差 0.05% 左右
  // 停止交易的那幾天，Yahoo 照抄的價格要跟著改
  for (let i = before + 1; i < day; i++) if (closes[i]) for (const list of bars.all) list[i] = closes[before];
  return [before, day, cashFactor];
}

/**
 * 直接修改 Yahoo 的回應，並加上 rawVolume（當時實際的成交股數）、priceRate、shareCount、refund；要在 parseYahooChart 之前做
 * @param market 上市 TWSE、上櫃 TPEX；官方清單收錄到哪一天，兩個市場可能不同
 */
export function applyActions(json: any, code: string, market: keyof CorporateActions['through'], actions: CorporateActions | null): any {
  const chart = json?.chart?.result?.[0];
  const quote = chart?.indicators?.quote?.[0];
  const adjusted: Prices | undefined = chart?.indicators?.adjclose?.[0]?.adjclose;
  if (!actions || !quote?.close || !adjusted) return json;

  const closes: Prices = quote.close;
  const bars: Bars = {
    dates: (chart.timestamp as number[]).map(taipeiDay),
    closes,
    volumes: quote.volume ?? [],
    all: [quote.open, quote.high, quote.low, closes].filter(Boolean),
    rates: closes.map((close, i) => (close! > 0 && adjusted[i]! > 0 ? adjusted[i]! / close! : null)),
    // 今天剛配股、分割，官方數字還沒到的，applyCloses 已經先照 Yahoo 的倍數算
    shareRates: quote.priceRate ?? closes.map(() => 1),
    shareCounts: quote.shareCount ?? closes.map(() => 1),
    refunds: closes.map(() => 0),
  };
  const { dates, rates } = bars;
  const yahooStep = (before: number, day: number) => rates[before]! / rates[day]!;

  /** 第 i 天比前一個有股價的日子，因為配現金變成幾倍 */
  const steps = new Map<number, number>();
  const changes = [
    ...Object.entries(actions.resized).map(([date, list]) => ({ date, change: list[code], isRights: false })),
    ...Object.entries(actions.rights).map(([date, list]) => ({ date, change: list[code], isRights: true })),
  ];
  // 由新到舊：先把後面的改對，前面的才知道後面換算了幾倍
  for (const { date, change, isRights } of changes.filter((c) => c.change).sort((a, b) => b.date.localeCompare(a.date))) {
    const fixed = fixShareChange(bars, date, change, isRights);
    if (!fixed) {
      const day = dates.indexOf(date);
      if (rates[day] && rates[day - 1]) steps.set(day, yahooStep(day - 1, day)); // 沒辦法核對，照 Yahoo 的
      continue;
    }
    const [before, day, cashFactor] = fixed;
    for (let i = before + 1; i < day; i++) steps.set(i, 1); // Yahoo 把減資退還的現金扣在停止交易期間
    steps.set(day, cashFactor);
  }
  quote.rawVolume = bars.volumes.map((volume, i) => (volume ?? 0) * bars.shareRates[i]);
  quote.priceRate = bars.shareRates;
  quote.shareCount = bars.shareCounts;
  quote.refund = bars.refunds;

  const cashDates = Object.keys(actions.cash).filter((date) => actions.cash[date][code]);
  /** 照抄前一天的（沒有人成交），股價還沒扣掉股利 */
  const isCopied = (i: number) => !bars.volumes[i] && closes[i] === closes[i - 1];
  for (const date of cashDates) {
    const day = dates.findIndex((d, i) => d >= date && rates[i] !== null && !isCopied(i)); // 那天沒有資料、沒有成交的，算在之後第一個有成交的日子
    if (day > 0) steps.set(day, actions.cash[date][code]);
  }

  /** 官方清單管得到的期間：第一次出現在清單上，到最新收錄那天。更早的可能還沒上市（興櫃），只能照 Yahoo */
  const first = [...cashDates, ...changes.filter((c) => c.change).map((c) => c.date)].sort()[0] ?? '9999';
  const isListed = (day: number) => dates[day] >= first && dates[day] <= actions.through[market] && !actions.pending?.[dates[day]]?.includes(code);

  let rate = 1; // 後一個有股價的日子的係數（改好的）
  let next = -1;
  for (let i = dates.length - 1; i >= 0; i--) {
    if (rates[i] === null) continue;
    if (next < 0) rate = rates[i]!;
    else {
      const yahoo = yahooStep(i, next);
      const isFake = Math.abs(yahoo - 1) < NOISE || isListed(next); // 微小浮動，或官方沒有的配息
      rate *= steps.get(next) ?? (isFake ? 1 : yahoo);
    }
    adjusted[i] = closes[i]! * rate;
    next = i;
  }
  return json;
}
