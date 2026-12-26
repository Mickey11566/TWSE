/**
 * 營收歷史 → 一檔股票每一天看到的營收成長（純函式）
 * scripts/revenue.mjs（每日排程）和持股健檢共用；Node 會直接執行這個檔，所以不要 import Angular
 */
import { PLAN_RULES } from './plan-rules.ts';
import type { RevenueHistory } from '../models/plan.model';

export const PUBLISH_DAY = 11; // 每個月 10 日前要公布上個月的營收，所以 11 日起才當作知道

/** YYYY/MM 往前或往後幾個月 */
export function shiftMonth(month: string, count: number): string {
  const [year, number] = month.split('/').map(Number);
  const total = year * 12 + number - 1 + count;
  return `${Math.floor(total / 12)}/${String((total % 12) + 1).padStart(2, '0')}`;
}

/** YYYY/MM/DD → 那天已經公布的最新月份 */
export function latestMonth(date: string): string {
  return shiftMonth(date.slice(0, 7), Number(date.slice(8)) >= PUBLISH_DAY ? -1 : -2);
}

/**
 * 一檔股票每一天看到的「近 3 個月營收比去年同期多幾 %」；資料不夠是 null
 * 去年的數字用公司這次公布的：合併、分割或會計方法改變時會重編，拿舊的比會算反（訊連 2026/11 是 -19%，用舊的變 +27%）
 * 最新一個月還沒抓到時，先用手上最新的
 */
export function dailyRevenueGrowth(store: RevenueHistory | null | undefined, code: string, dates: string[]): (number | null)[] {
  const list = store?.revenue[code];
  if (!store || !list) return dates.map(() => null);
  const indexOf = new Map(store.months.map((month, i) => [month, i]));
  const valueAt = (month: string) => list[indexOf.get(month) ?? -1] ?? null;
  /** 近 3 個月合計；有一個月沒資料就是 null */
  const total = (month: string, read: (month: string) => number | null) => {
    const values = Array.from({ length: PLAN_RULES.warning.revenueMonths }, (_, back) => read(shiftMonth(month, -back)));
    return values.reduce((sum, v) => (sum === null || v === null ? null : sum + v), 0);
  };
  const growth = (month: string) => {
    const [now, before] = [total(month, valueAt), total(month, (m) => store.base?.[code]?.[m] ?? valueAt(shiftMonth(m, -12)))];
    return now === null || before === null || !(before > 0) ? null : (now / before - 1) * 100;
  };
  const cache = new Map<string, number | null>();
  return dates.map((date) => {
    let month = [latestMonth(date), store.months.at(-1)!].sort()[0];
    while ((store.since?.[month] ?? '') > date) month = shiftMonth(month, -1);
    if (!cache.has(month)) cache.set(month, growth(month));
    return cache.get(month)!;
  });
}
