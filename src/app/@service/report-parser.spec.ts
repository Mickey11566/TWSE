import { parseSignals } from './block-warrant.service';
import { cellText, parseReport, stockCodeOf } from './report-parser';
import { yahooUrl } from './stock-info.service';
import type { ReportBlock } from '../models/report.model';

const REPORT = `
<div class="container">
  <h1>🎯 測試策略</h1>
  <p class="subtitle">報表日期: 2026-12-21</p>
  <h2>📊 績效總覽</h2>
  <div class="stats">
    <div class="stat-card"><div class="label">年化報酬率</div><div class="value" style="color:#00ff00;">+46.3%</div></div>
    <div class="stat-card"><div class="label">最大回撤</div><div class="value" style="color:#ff4444;">-26.0%</div></div>
  </div>
  <h2>交易</h2>
  <table>
    <tr><th>股票</th><th>原因</th><th>報酬</th></tr>
    <tr><td><a href="https://example.com/1">2330</a></td><td>🔴 停損</td><td>-3.0%</td></tr>
    <tr><td><a href="javascript:alert(1)">2317</a></td><td>🟢 停利</td><td>+5.0%</td></tr>
  </table>
  <h2>月度報酬</h2>
  <table><thead><tr><th>月份</th><th>月報酬</th></tr></thead>
    <tr><td>2025-12</td><td>+1.5%</td></tr><tr><td>2026-01</td><td>-2.0%</td></tr></table>
  <h2>曲線</h2><canvas id="eq"></canvas><canvas id="eq90"></canvas>
</div>
<script>
new Chart(document.getElementById('eq').getContext('2d'),{
 data:{labels:["2026-01-01", "2026-01-02"],datasets:[{label:"A",data:[100.0, NaN],borderColor:'#fff'},{label:"B",data:[100, 90],borderDash:[6,4]}]},
 options:{scales:{y:{type:'logarithmic'}}}
});
var _next=[{label:"C",data:[100, 80],borderColor:'#fff'}];
new Chart(document.getElementById('eq90').getContext('2d'),{
 data:{labels:["2026-01-01", "2026-01-02"],datasets:_next}
});
</script>`;

describe('parseReport', () => {
  const report = parseReport(REPORT);
  const block = (section: number): ReportBlock => report.sections[section].blocks[0];

  it('拆出標題、段落，並去掉裝飾 emoji', () => {
    expect(report.title).toBe('測試策略');
    expect(report.sections.map((s) => s.title)).toEqual(['績效總覽', '交易', '月度報酬', '曲線']);
  });

  it('來源的綠漲紅跌轉成台股的紅漲綠跌', () => {
    const stats = block(0);
    if (stats.kind !== 'stats') return fail('應為 stats');
    expect(stats.items.map((s) => s.tone)).toEqual(['up', 'down']);
  });

  it('模擬交易頁的績效格也讀得到', () => {
    const r = parseReport('<div class="wrap"><h2>過去兩個月</h2><div class="kpis"><div class="kpi"><div class="kl">報酬率</div><div class="kv">-10.9%</div></div></div></div>');
    const b = r.sections[0].blocks[0];
    if (b.kind !== 'stats') return fail('應為 stats');
    expect(b.items.map((s) => [s.label, s.value])).toEqual([['報酬率', '-10.9%']]);
  });

  it('表格保留燈號，並擋掉不安全的連結', () => {
    const b = block(1);
    if (b.kind !== 'table') return fail('應為 table');
    expect(cellText(b.table.rows[0].cells[1])).toBe('🔴 停損');
    expect(b.table.rows[0].cells[0].runs[0].href).toBe('https://example.com/1');
    expect(b.table.rows[1].cells[0].runs[0].href).toBeUndefined();
    expect(b.table.numeric).toEqual([false, false, true]);
  });

  it('只有「股票」欄的代號會被認出來', () => {
    const b = block(1);
    if (b.kind !== 'table') return fail('應為 table');
    const { cells } = b.table.rows[0];
    expect(stockCodeOf(b.table, 0, cells[0])).toBe('2330');
    expect(stockCodeOf(b.table, 1, cells[0])).toBeNull(); // 同樣是數字，但不是股票欄
    expect(yahooUrl('2330', 'TWSE')).toContain('/2330.TW');
    expect(yahooUrl('3529', 'TPEX')).toContain('/3529.TWO');
  });

  it('月報酬轉成年 × 月', () => {
    const b = block(2);
    if (b.kind !== 'heatmap') return fail('應為 heatmap');
    expect(b.rows.map((r) => r.year)).toEqual(['2025', '2026']);
    expect(b.rows[0].months[11]).toBe(1.5);
    expect(b.rows[1].months[0]).toBe(-2);
  });

  it('讀得到報表附的每日資金曲線；格式不對就不畫', () => {
    const blocks = (json: string) =>
      parseReport(`<div class="container"><h2>資金曲線</h2><img src="chart.png" alt="圖"><script type="application/json" id="equityCurve">${json}</script></div>`).sections[0].blocks;
    const labels = ['2026-12-23', '2026-12-24'];
    expect(blocks(JSON.stringify({ labels, series: [{ name: 'GUARD', values: [100, 102.5] }, { name: '0050', values: [100, null] }] }))[1]).toEqual({
      kind: 'chart',
      chart: { labels, series: [{ name: 'GUARD', values: [100, 102.5], dashed: false }, { name: '0050', values: [100, null], dashed: true }], log: true },
    });
    expect(blocks('壞掉').map((b) => b.kind)).toEqual(['image']);
  });

  it('從 Chart.js 程式碼取出數列', () => {
    const b = block(3);
    if (b.kind !== 'chart') return fail('應為 chart');
    expect(b.chart.log).toBeTrue();
    expect(b.chart.series).toEqual([
      { name: 'A', values: [100, null], dashed: false },
      { name: 'B', values: [100, 90], dashed: true },
    ]);
    // 第二張圖的資料存在變數裡，不能混進第一張
    const next = report.sections[3].blocks[1];
    if (next.kind !== 'chart') return fail('應為 chart');
    expect(next.chart.series).toEqual([{ name: 'C', values: [100, 80], dashed: false }]);
    expect(next.chart.log).toBeFalse();
  });

  it('不是報表的內容要丟錯誤', () => {
    expect(() => parseReport('<app-root></app-root>')).toThrowError();
  });
});

describe('parseSignals', () => {
  it('NaN 與 Infinity 轉成 null，不動到文字', () => {
    const data = parseSignals('{"date": "NaN, x", "a": NaN, "b": [-Infinity, 1]}') as unknown;
    expect(data).toEqual({ date: 'NaN, x', a: null, b: [null, 1] });
  });
});
