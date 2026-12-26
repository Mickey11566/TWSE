import { newestFirst } from './newest-first';
import { cellText, parseReport } from './report-parser';

const sectionOf = (table: string) => newestFirst(parseReport(`<div class="container"><h2>段落</h2>${table}</div>`).sections[0]);
const tableOf = (html: string) => {
  const [block] = sectionOf(html).blocks;
  if (block.kind !== 'table') throw new Error('應為表格');
  return { order: block.table.order, rows: block.table.rows.map((r) => cellText(r.cells[0])) };
};

describe('newestFirst', () => {
  it('有日期的表格，新的在上面；同一天的維持原本的順序', () => {
    const { order, rows } = tableOf(`<table><tr><th>股票</th><th>日期</th><th>金額</th></tr>
      <tr><td>A</td><td>2026-12-18</td><td>9</td></tr><tr><td>B</td><td>2026-12-22</td><td>8</td></tr>
      <tr><td>C</td><td>2026-12-11</td><td>7</td></tr><tr><td>D</td><td>2026-12-22</td><td>6</td></tr></table>`);
    expect(rows).toEqual(['B', 'D', 'A', 'C']);
    expect(order).toBe('日期新的在上面');
  });

  it('買賣紀錄看出場日，不看進場日', () => {
    const { order, rows } = tableOf(`<table><tr><th>股票</th><th>進場日</th><th>出場日</th></tr>
      <tr><td>A</td><td>2026-10-22</td><td>2026-11-06</td></tr><tr><td>B</td><td>2026-09-01</td><td>2026-12-07</td></tr></table>`);
    expect(rows).toEqual(['B', 'A']);
    expect(order).toBe('出場日新的在上面');
  });

  it('有名次意義的表格不動，只註明怎麼排', () => {
    const drawdowns = tableOf(`<table><tr><th>#</th><th>開始日</th><th>恢復日</th><th>最大深度</th></tr>
      <tr><td>#1</td><td>2024-06-11</td><td>2025-08-08</td><td>-26.0%</td></tr><tr><td>#2</td><td>2026-10-15</td><td>2026-12-24</td><td>-20.7%</td></tr></table>`);
    expect(drawdowns).toEqual({ order: '跌最深的在上面', rows: ['#1', '#2'] });
    const plans = tableOf(`<table><tr><th>股票</th><th>執行日</th></tr><tr><td>A</td><td>2026-12-24</td></tr><tr><td>B</td><td>2026-12-28</td></tr></table>`);
    expect(plans).toEqual({ order: 'AI 評分高的在上面', rows: ['A', 'B'] });
  });

  it('沒有日期的表格原封不動', () => {
    expect(tableOf('<table><tr><th>股票</th><th>總貢獻</th></tr><tr><td>A</td><td>1</td></tr><tr><td>B</td><td>2</td></tr></table>')).toEqual({ order: undefined, rows: ['A', 'B'] });
  });

  it('月報酬熱圖，最新的年份在最上面', () => {
    const [block] = sectionOf('<table><tr><th>月份</th><th>月報酬</th></tr><tr><td>2025-12</td><td>+1.5%</td></tr><tr><td>2026-01</td><td>-2.0%</td></tr></table>').blocks;
    if (block.kind !== 'heatmap') throw new Error('應為熱圖');
    expect(block.rows.map((r) => r.year)).toEqual(['2026', '2025']);
  });
});
