import { yearRows } from './year-rows';
import type { PlanMonth } from '../models/plan.model';
import type { StrategyKey, StrategyScore } from '../models/quant.model';
import type { Report } from '../models/report.model';

/** 報表的成績和同期 0050；讀不到就是 null，不顯示成績卡 */
export function scoreOf(report: Report, strategy: StrategyKey): StrategyScore | null {
  const blocks = report.sections.flatMap((s) => s.blocks);
  const stats = blocks.flatMap((b) => (b.kind === 'stats' ? b.items : []));
  const valueOf = (label: string) => stats.find((s) => s.label === label)?.value;
  const [annual, drawdown] = [valueOf('年化報酬率'), valueOf('最大回撤')];
  const years = blocks.flatMap((b) => (b.kind === 'heatmap' ? b.rows : []));
  const [first] = [...years].sort((a, b) => a.year.localeCompare(b.year));
  if (!annual || !drawdown || !first) return null;
  const month = first.months.findIndex((value) => value !== null) + 1;
  const holdings = report.sections.find((s) => s.title.includes('模擬帳戶'));
  const rows = holdings?.blocks.flatMap((b) => (b.kind === 'table' ? b.table.rows : []));
  return {
    strategy,
    from: `${first.year}/${String(month).padStart(2, '0')}`,
    simulated: { annual, drawdown, marketAnnual: valueOf('0050 年化報酬') ?? '—', marketDrawdown: valueOf('0050 最大回撤') ?? '—' },
    winRate: valueOf('勝率') ?? '—',
    trades: valueOf('完成交易數') ?? '—',
    averagePercent: valueOf('平均報酬/筆') ?? '—',
    holdings: rows ? rows.length : null,
  };
}

/** 每年的 0050 報酬 %：以前的固定不變，之後的用操作單的每月資料 */
export function marketYears(past: Record<string, number>, months: PlanMonth[]): Record<string, number> {
  return { ...past, ...Object.fromEntries(yearRows(months).map((row) => [row.year, row.market])) };
}

/** 每月報酬加上同期 0050 的全年報酬；沒有那一年的就空著 */
export function addMarket(report: Report, years: Record<string, number>): Report {
  const sections = report.sections.map((s) => ({
    ...s,
    blocks: s.blocks.map((b) => (b.kind === 'heatmap' ? { ...b, rows: b.rows.map((row) => ({ ...row, market: years[row.year] })) } : b)),
  }));
  return { ...report, sections };
}
