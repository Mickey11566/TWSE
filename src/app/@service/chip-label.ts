import { reportDate } from './clarify-report';
import { cellText } from './report-parser';
import type { ChipData, InstMeta } from '../models/institutional-rank.model';
import type { Report, ReportBlock, ReportCell, ReportTable } from '../models/report.model';

/** 傍晚抓到的是初版：證交所約 19:30～19:45 才補上鉅額交易，所以 20:10 會再抓一次 */
export const EARLY_NOTE = '法人資料還是初版，沒含鉅額交易，外資持股是估的。晚上 8:30 後重新整理，就會換成最終版。';
/** 買賣超已經是最終版，只剩外資持股；官方寫 20:00 公布，實際常常更晚 */
export const FOREIGN_NOTE = '證交所還沒公布這天的外資持股，先用買賣超估，誤差很小。公布後會自動換成正式的（上櫃的晚上 10 點後才是最終版）。';

/** 法人資料還沒到齊時，畫面上的說明；到齊了、或不知道是哪一版，就是空的 */
export function missingNote(meta: InstMeta | null, date: string): string {
  if (!meta || meta.final || meta.date !== date) return '';
  return meta.flows_final ? FOREIGN_NOTE : EARLY_NOTE;
}

/** 門檻和 wocker 的 institutional.py 相同，那邊改了這裡要跟著改 */
function chipLabel(change: number | undefined): string {
  if (change === undefined) return '⚪ 無資料';
  if (change > 2) return '🟢 大買';
  if (change > 0.5) return '🟡 小買';
  if (change < -2) return '🔴 大賣';
  if (change < -0.5) return '🟠 小賣';
  return '⚪ 中性';
}

/**
 * 報表是傍晚做的，裡面的籌碼標籤用的是初版；換成同一天最新的。
 * 日期不同就不動，報表和籌碼才不會對不上
 */
export function updateChips(report: Report, chips: ChipData | null): Report {
  if (!chips || chips.date !== reportDate(report)) return report;
  const note: ReportBlock[] = chips.note ? [{ kind: 'text', runs: [{ text: chips.note, tone: '', bold: true }] }] : [];
  const updateBlock = (block: ReportBlock): ReportBlock[] =>
    block.kind === 'table' && block.table.head.includes('籌碼')
      ? [...note, { ...block, table: updateTable(block.table, chips.changes) }]
      : [block];
  return { ...report, sections: report.sections.map((s) => ({ ...s, blocks: s.blocks.flatMap(updateBlock) })) };
}

function updateTable(table: ReportTable, changes: Map<string, number>): ReportTable {
  const column = table.head.indexOf('籌碼');
  const rows = table.rows.map((row) => {
    const cells = [...row.cells];
    cells[column] = chipCell(changes.get(cellText(row.cells[0])));
    return { ...row, cells };
  });
  return { ...table, rows };
}

/** 第一行標籤，第二行增減幅度；沒資料就不寫幅度，免得看成沒有變化 */
function chipCell(change: number | undefined): ReportCell {
  const label = { text: chipLabel(change), tone: '' as const, bold: false };
  if (change === undefined) return { tone: '', runs: [label] };
  return {
    tone: '',
    runs: [label, { text: `${change < 0 ? '' : '+'}${change.toFixed(1)}%`, tone: change > 2 ? 'up' : change < -2 ? 'down' : '', bold: true, br: true }],
  };
}
