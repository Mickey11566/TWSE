import { cellText } from './report-parser';
import type { ReportBlock, ReportSection, ReportTable } from '../models/report.model';

/** 用哪一欄的日期排；同一張表有好幾欄時，前面的優先 */
const DATE_COLUMNS = ['出場日', '模擬進場日', '日期'];

/** 順序本來就有意義的表格，不改，只註明是怎麼排的：欄位 → 說明 */
const RANKED: Record<string, string> = {
  操作狀態: '先列入選，再列候補、觀察；同一種照 AI 評分，高的在上面',
  執行日: 'AI 評分高的在上面',
  最大深度: '跌最深的在上面',
};

/** 有日期的表格改成新的在上面，並註明每張表是怎麼排的 */
export function newestFirst(section: ReportSection): ReportSection {
  return { ...section, blocks: section.blocks.map(sortBlock) };
}

function sortBlock(block: ReportBlock): ReportBlock {
  if (block.kind === 'heatmap') return { ...block, rows: [...block.rows].sort((a, b) => b.year.localeCompare(a.year)) };
  return block.kind === 'table' ? { ...block, table: sortTable(block.table) } : block;
}

function sortTable(table: ReportTable): ReportTable {
  const ranked = table.head.find((h) => RANKED[h]);
  if (ranked) return { ...table, order: RANKED[ranked] };
  const name = DATE_COLUMNS.find((h) => table.head.includes(h));
  if (!name) return table;
  const column = table.head.indexOf(name);
  const dateOf = (row: ReportTable['rows'][number]) => cellText(row.cells[column]);
  // 同一天的維持原本的順序
  return { ...table, order: `${name}新的在上面`, rows: [...table.rows].sort((a, b) => dateOf(b).localeCompare(dateOf(a))) };
}
