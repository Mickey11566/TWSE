import { removeBaseline } from './remove-baseline';
import { cellText, parseReport } from './report-parser';

const REPORT = parseReport(`<div class="wrap">
  <a class="card" href="report_guard.html"><span class="tag">GUARD</span><p class="desc">v8.5 + 弱勢去風險</p></a>
  <a class="card" href="report_v85.html"><span class="tag">v8.5 · 基準</span></a>
  <h2>近 90 天（4 策略 vs 3 ETF）</h2>
  <p>四策略報酬：GUARD -15.4%、v8.5 -11.2%、00877 -39.4%。</p>
  <table><tr><th>策略</th><th>年化</th></tr>
    <tr><td><b>GUARD</b></td><td>+37.0%</td></tr>
    <tr><td><b>v8.5</b><br><span>momentum_v85</span></td><td>+31.3%</td></tr></table>
  <table><tr><th>情境</th><th>策略</th></tr>
    <tr><td>齊漲</td><td><b>GUARD</b> / <b>v8.5</b></td></tr></table>
  <canvas id="eq"></canvas>
  <div class="disclaimer">四策略共用同一組 v8.5 評分</div>
</div><script>
new Chart(document.getElementById('eq').getContext('2d'),{
 data:{labels:["2026-01-01"],datasets:[{label:"GUARD",data:[100]},{label:"v8.5",data:[100]}]}
});
</script>`);

describe('removeBaseline', () => {
  const report = removeBaseline(REPORT);
  const [text, summary, guide, chart] = report.sections[0].blocks;

  it('任何文字都不再出現 v8.5', () => {
    expect(JSON.stringify(REPORT)).toContain('v8.5');
    expect(JSON.stringify(report)).not.toContain('v8.5');
  });

  it('只拿掉基準，其他策略與 ETF 保留', () => {
    expect(report.cards.map((c) => c.tag)).toEqual(['GUARD']);
    expect(report.sections[0].title).toBe('近 90 天（3 策略 vs 3 ETF）');
    if (text.kind !== 'text' || summary.kind !== 'table' || guide.kind !== 'table' || chart.kind !== 'chart') {
      return fail('區塊類型不符');
    }
    expect(text.runs.map((r) => r.text).join('')).toBe('三策略報酬：GUARD -15.4%、00877 -39.4%。');
    expect(summary.table.rows.length).toBe(1);
    expect(cellText(guide.table.rows[0].cells[1])).toBe('GUARD');
    expect(chart.chart.series.map((s) => s.name)).toEqual(['GUARD']);
  });
});
