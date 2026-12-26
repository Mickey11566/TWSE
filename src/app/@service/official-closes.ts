/**
 * 網頁自己抓的 Yahoo 股價，把收盤價換成官方的（純函式）；持股健檢、雷達面板用
 *
 * Yahoo 的收盤價偶爾會錯，最高收盤價和出場價就跟著錯：
 * 1. 漏掉一天、照抄前一天，或某一天寫錯
 * 2. 現金增資前後，有幾天多換算了 1～2%（浩鼎 2026/10/14～10/21）
 * 3. 停止交易等分割的，還沒恢復交易就先換算（騰雲 2026/12，531 元變成 132.75 元）
 *
 * 最近幾天連開高低也換成官方的：Yahoo 最新一天常在半夜暫時不見，沒有開盤價就看不出有沒有收紅
 *
 * 每日排程有整天的官方行情，用的是 scripts/official-quotes.mjs，不是這個；Node 也會直接執行這個檔，所以不要 import Angular
 */
import { isOnTick } from './corporate-actions.ts';
import { taipeiDay } from './triple-signal.ts';
import type { CorporateActions } from '../models/corporate-action.model';
import type { OfficialCloses } from '../models/official-closes.model';

type Prices = (number | null)[];

/** 差這麼多以內算相同：Yahoo 的股價有很小的誤差 */
const SAME = 0.0005;
/** 看前後幾天，才知道平常是幾倍 */
const NEAR_DAYS = 5;
/** 今天剛除權的，股價變動超過這個比例才當作配股、分割；比較小的可能是現金增資，手上的股數不會變 */
const BIG_CHANGE = 0.1;

const isSame = (a: number, b: number) => Math.abs(a / b - 1) < SAME;
const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

/** 格式對不對；不對的當作沒有，不然股價會整個讀不出來 */
export const isCloses = (data: any): data is OfficialCloses => Array.isArray(data?.days) && !!data.closes;

/** Yahoo 連日期都沒列的交易日，先插一筆空的；比最早的資料還早的不用（那時還沒上市） */
function insertDays(times: number[], lists: Prices[], days: string[]): void {
  const listed = new Set(times.map(taipeiDay));
  const first = taipeiDay(times[0]);
  for (const day of days.filter((d) => d > first && !listed.has(d))) {
    const next = times.findIndex((time) => taipeiDay(time) > day);
    const at = next < 0 ? times.length : next;
    times.splice(at, 0, Date.parse(`${day.replaceAll('/', '-')}T01:00:00Z`) / 1000); // 台灣早上 9 點
    for (const list of lists) list.splice(at, 0, null);
  }
}

/**
 * 直接修改 Yahoo 的回應；要在 applyActions 之前做，因為這裡會把 Yahoo 換算過的股價變回當時的
 * @param actions 官方除權息、減資；股數變過的前後，倍數本來就不同
 */
export function applyCloses(json: any, code: string, market: keyof CorporateActions['through'], official: OfficialCloses | null, actions: CorporateActions | null): any {
  const chart = json?.chart?.result?.[0];
  const quote: Record<string, Prices> | undefined = chart?.indicators?.quote?.[0];
  const adjusted: Prices | undefined = chart?.indicators?.adjclose?.[0]?.adjclose;
  const list = official?.closes[code];
  if (!list || !actions || !quote?.['close'] || !adjusted) return json;

  // 除權息還沒收錄到的日子不能用：這裡會拿掉 Yahoo 的換算，之後沒有官方的參考價可以換算回來
  const days = official.days.filter((day) => day <= actions.through[market]);
  if (!days.length) return json;
  insertDays(chart.timestamp, [...Object.values(quote), adjusted], days.filter((_, i) => list[i]));
  const { close, volume = [] } = quote;
  const shape = [quote['open'], quote['high'], quote['low']].filter(Boolean);
  const dates: string[] = chart.timestamp.map(taipeiDay);
  const priceOf = new Map(days.map((day, i) => [day, list[i]]));
  /** 最近幾天的官方 [開, 高, 低]；沒有的用 Yahoo 的 */
  const barOf = new Map((official.recentDays ?? []).map((day, i) => [day, official.recent?.[code]?.[i]]));
  /** 每天的官方收盤價；那天沒有成交是 null，官方檔案沒有那天是 undefined */
  const prices = dates.map((date) => priceOf.get(date));
  const hasPrice = prices.map(Boolean);
  const [first, last] = [hasPrice.indexOf(true), hasPrice.lastIndexOf(true)];
  if (first < 0) return json;

  /** Yahoo 是官方的幾倍（後來有除權、減資就不是 1）；沒有成交量的是照抄前一天的，不能看 */
  const ratios = prices.map((price, i) => (price && close[i]! > 0 && volume[i]! > 0 ? close[i]! / price : null));
  const changes = [actions.rights, actions.resized].flatMap((all) => Object.keys(all).filter((date) => all[date][code]));
  /** 第 i 天附近平常是幾倍，不看隔著除權、減資的；只有一兩天不同的，就是那幾天錯了 */
  const usualRatio = (i: number): number => {
    const near: number[] = [];
    for (let k = Math.max(0, i - NEAR_DAYS); k <= i + NEAR_DAYS && k < dates.length; k++) {
      const [from, to] = [dates[Math.min(i, k)], dates[Math.max(i, k)]];
      if (ratios[k] && !changes.some((date) => date > from && date <= to)) near.push(ratios[k]!);
    }
    return near.length ? median(near) : 1;
  };

  /** 還原係數（還原價 ÷ 收盤價）不變；Yahoo 沒有那天的，看後一天，再看前一天 */
  const rates = close.map((c, i) => (c! > 0 && adjusted[i]! > 0 ? adjusted[i]! / c! : null));
  const setClose = (i: number, price: number) => {
    close[i] = price;
    adjusted[i] = price * (rates[i] ?? rates[i + 1] ?? rates[i - 1] ?? 1);
  };
  /** 開高低收都換算成 scale 倍 */
  const scaleBar = (i: number, scale: number) => {
    if (!close[i] || isSame(scale, 1)) return;
    for (const list of shape) if (list[i]) list[i] = list[i]! * scale;
    if (volume[i]) volume[i] = volume[i]! / scale;
    setClose(i, close[i]! * scale);
  };
  /** 沒有人成交：照抄前一天的 */
  const copyBar = (i: number) => {
    setClose(i, close[i - 1] ?? close[i]!);
    for (const list of shape) list[i] = close[i];
  };

  // 官方檔案晚上才更新：今天剛除權、減資而且有成交的，Yahoo 已經把以前的都換算過了，先照它的倍數
  const lastDay = days.at(-1)!;
  const isNew = dates.some((date, i) => date > lastDay && volume[i]! > 0);
  const today = isNew && ratios[last] && isSame(ratios[last]!, usualRatio(last)) && !isSame(ratios[last]!, 1) ? ratios[last]! : 1;

  // 比官方收盤價更早的日子，也換回當時的股價，前後才接得起來
  const older = today / usualRatio(first);
  for (let i = 0; i < first; i++) scaleBar(i, older);
  let lastVolume = 0;
  for (let i = first; i < dates.length; i++) {
    if (dates[i] > lastDay) {
      if (close[i] && !volume[i]) copyBar(i);
      continue;
    }
    if (prices[i] === undefined) scaleBar(i, today / usualRatio(i)); // 官方檔案缺這天：照 Yahoo 的，只換算倍數
    else if (prices[i] === null) copyBar(i);
    else {
      // 收盤價寫錯的那天，開高低通常是對的：看用哪個倍數換算，才會剛好是升降單位的倍數
      const [own, usual] = [ratios[i], usualRatio(i)];
      const onTick = (ratio: number) => shape.filter((list) => isOnTick(list[i]! / ratio)).length;
      const ratio = own && (isSame(own, usual) || onTick(own) >= onTick(usual)) ? own : usual;
      // 四捨五入到分，開盤和收盤一樣時才會剛好相等，不會被當成收紅
      for (const list of shape) if (list[i]) list[i] = (Math.round((list[i]! / ratio) * 100) / 100) * today;
      barOf.get(dates[i])?.forEach((price, k) => (shape[k][i] = price * today));
      // 官方有收盤價就是有成交；Yahoo 沒有成交量的，先當作和上次一樣，不然除權、減資那天會被當成沒有成交，股價就不會換算
      volume[i] = volume[i] ? volume[i]! * (ratio / today) : lastVolume || volume.find((v) => v) || 1;
      lastVolume = volume[i]!;
      setClose(i, prices[i]! * today);
    }
  }
  if (today !== 1) {
    quote['priceRate'] = dates.map((date) => (date <= lastDay ? today : 1));
    quote['shareCount'] = dates.map((date) => (date <= lastDay && Math.abs(today - 1) > BIG_CHANGE ? 1 / today : 1));
  }
  return json;
}
