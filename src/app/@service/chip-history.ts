/**
 * 籌碼歷史 → 一檔股票每一天的籌碼狀態（純函式）
 * scripts/chips.mjs（每日排程）和持股健檢共用；Node 會直接執行這個檔，所以不要 import Angular
 */
import { PLAN_RULES, chipState } from './plan-rules.ts';
import type { ChipHistory, DailyChip } from '../models/plan.model';

const RULES = PLAN_RULES.chip;
const MARGIN_FALLBACK_WEEKS = 3; // 上週沒有融資資料時，最多往前找幾週
export const MAX_MISSING_WEEKS = 3; // 13 週裡最多可以缺幾週，再多就不判斷

/** YYYY/MM/DD → 第幾週（週一開始），同一週的日期會得到同一個數字 */
export function weekNumber(date: string): number {
  const [y, m, d] = date.split('/').map(Number);
  return Math.floor((Date.UTC(y, m - 1, d) / 86_400_000 + 3) / 7);
}

const UNKNOWN: DailyChip = { state: chipState(null, null), flowPercent: null, marginPercent: null };

/**
 * 一檔股票每一天的籌碼狀態；整週都用上一週的資料，所以一週最多變一次
 * @returns 和 fullDates 一樣長；沒有這檔的資料時全部當「普通」
 */
export function dailyChips(
  chips: ChipHistory | null | undefined,
  code: string,
  { fullDates, volumes, rawVolumes = volumes }: { fullDates: string[]; volumes: number[]; rawVolumes?: number[] },
): DailyChip[] {
  const flow = chips?.flow[code];
  const margin = chips?.margin[code];
  if (!chips || !flow || !margin) return fullDates.map(() => UNKNOWN);
  const indexOf = new Map(chips.weeks.map((date, i) => [weekNumber(date), i]));
  const valueAt = (list: (number | null)[], week: number) => list[indexOf.get(week) ?? -1] ?? null;

  const flowPercent = (week: number, day: number) => {
    let lots = 0;
    let missing = 0;
    for (let back = 1; back <= RULES.flowWeeks; back++) {
      const value = valueAt(flow, week - back);
      if (value === null) missing++;
      else lots += value;
    }
    const volume = rawVolumes.slice(day - RULES.volumeDays, day).reduce((sum, v) => sum + v, 0);
    return day < RULES.volumeDays || missing > MAX_MISSING_WEEKS || !volume ? null : ((lots * 1000) / volume) * 100;
  };
  const marginPercent = (week: number) => {
    for (let back = 1; back <= MARGIN_FALLBACK_WEEKS; back++) {
      const value = valueAt(margin, week - back);
      if (value !== null) return value / 10;
    }
    return null;
  };

  let current = UNKNOWN;
  let currentWeek: number | null = null;
  return fullDates.map((date, day) => {
    const week = weekNumber(date);
    if (week !== currentWeek) {
      currentWeek = week;
      const [f, m] = [flowPercent(week, day), marginPercent(week)];
      current = { state: chipState(f, m), flowPercent: f, marginPercent: m };
    }
    return current;
  });
}
