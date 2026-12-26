import { cellText, parseReport } from '../@service/report-parser';
import { headingLabel, legendsOf, lightLabel } from './legend';

const table = (head: string[], ...rows: string[][]) =>
  `<table><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('')}</table>`;

const report = parseReport(`<div class="container">
  <h2>🚀 今日執行單</h2>${table(['股票代號', '操作狀態', '🏛️ 籌碼', '📰 新聞'], ['2330', '🟢 #1', '🟠 小賣<br>-1.2%', '⚪ 中性'], ['2317', '🟡', '-', '-'], ['2603', '⛔ #3', '-', '-'])}
  <h2>📋 今日 AI 交易執行單</h2><h3>🔴</h3>${table(['股票', '出場日', '觸發原因'], ['2330', '2026-12-22', '🔴'], ['2317', '2026-12-22', '🟢 停利'])}
  <h2>其他</h2>${table(['市場情境', '原因'], ['盤整', '減碼保護'])}
</div>`);
const [plan, today, other] = report.sections;

describe('圖示說明', () => {
  it('只放這個段落用得到的說明', () => {
    expect(legendsOf(plan).map((g) => g.title)).toEqual(['操作狀態', '文字深淺與顏色', '籌碼', '新聞']);
    expect(legendsOf(today).map((g) => g.title)).toEqual(['出場原因']);
    expect(legendsOf(other)).toEqual([]);
  });

  it('只有燈號的欄位補上中文，已有中文的不重複', () => {
    const b = plan.blocks[0];
    if (b.kind !== 'table') return fail('應為 table');
    expect(b.table.rows.map((r) => lightLabel('操作狀態', r.cells[1]))).toEqual(['入選', '候補', '剔除']);
    expect(lightLabel('籌碼', b.table.rows[0].cells[2])).toBe('');

    const exits = today.blocks[1];
    if (exits.kind !== 'table') return fail('應為 table');
    expect(exits.table.rows.map((r) => lightLabel('觸發原因', r.cells[2]))).toEqual(['停損', '']);
    expect(headingLabel(today, '🔴')).toBe('🔴 近 7 日出場');
  });

  it('小賣的橘燈要保留', () => {
    const b = plan.blocks[0];
    if (b.kind !== 'table') return fail('應為 table');
    expect(cellText(b.table.rows[0].cells[2])).toContain('🟠 小賣');
  });
});
