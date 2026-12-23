import type { Report, ReportBlock, TextRun } from '../models/report.model';

/** wocker 的報表仍包含 v8.5 基準，網頁只介紹三個正式策略，所以顯示前先拿掉 */
export function removeBaseline(report: Report): Report {
  return {
    ...report,
    intro: cleanRuns(report.intro),
    footer: cleanRuns(report.footer),
    cards: report.cards
      .filter((c) => c.href !== 'report_v85.html')
      .map((c) => ({ ...c, desc: cleanText(c.desc) })),
    sections: report.sections.map((s) => ({
      title: cleanText(s.title),
      blocks: s.blocks.map(cleanBlock),
    })),
  };
}

const isBaseline = (name: string) => name.trim().startsWith('v8.5');

function cleanBlock(block: ReportBlock): ReportBlock {
  switch (block.kind) {
    case 'text':
      return { ...block, runs: cleanRuns(block.runs) };
    case 'chart':
      return {
        ...block,
        chart: { ...block.chart, series: block.chart.series.filter((s) => !isBaseline(s.name)) },
      };
    case 'table':
      return {
        ...block,
        table: {
          ...block.table,
          rows: block.table.rows
            .filter((r) => !isBaseline(r.cells[0]?.runs.map((x) => x.text).join('') ?? ''))
            .map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c, runs: cleanRuns(c.runs) })) })),
        },
      };
    default:
      return block;
  }
}

/** 「GUARD / v8.5」拆成三段文字，連同前面的斜線一起拿掉 */
function cleanRuns(runs: TextRun[]): TextRun[] {
  return runs
    .filter((r, i) => r.text.trim() !== 'v8.5' && !(r.text.trim() === '/' && runs[i + 1]?.text.trim() === 'v8.5'))
    .map((r) => ({ ...r, text: cleanText(r.text) }));
}

function cleanText(text: string): string {
  return text
    .replace(/、v8\.5 [+\-−]?[\d.]+%/g, '') // 期間報酬：…、v8.5 -11.2%
    .replace(/v8\.5 \+ /g, '動量選股 + ')
    .replace(/v8\.5 (?=動量|方法論)/g, '')
    .replace(/v8\.5 評分/g, '動量評分')
    .replace(/四(?=策略|個正式策略)/g, '三')
    .replace(/4 (?=策略)/g, '3 ');
}
