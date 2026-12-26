import type { PlanMonth } from '../models/plan.model';
import type { HeatmapRow } from '../models/report.model';

/** 每個月底的總資金 → 一年一列的月報酬 %，最新的年份在最前面 */
export function yearRows(months: PlanMonth[]): (HeatmapRow & { total: number; market: number })[] {
  const percent = (now: number, before: number) => (now / before - 1) * 100;
  const start = { month: '', equity: 1, market: 1 };
  const years = [...new Set(months.map((m) => m.month.slice(0, 4)))];
  return years
    .map((year) => {
      const first = months.findIndex((m) => m.month.startsWith(year));
      const list = months.filter((m) => m.month.startsWith(year));
      const [before, last] = [months[first - 1] ?? start, list.at(-1)!];
      const values = Array<number | null>(12).fill(null);
      list.forEach((m, i) => (values[Number(m.month.slice(5)) - 1] = percent(m.equity, (list[i - 1] ?? before).equity)));
      return { year, months: values, total: percent(last.equity, before.equity), market: percent(last.market, before.market) };
    })
    .reverse();
}
