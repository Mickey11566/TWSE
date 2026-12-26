import { arrangeReport } from './arrange-report';
import { clarifyReport } from './clarify-report';
import { cellText, parseReport } from './report-parser';
import type { ReportTable } from '../models/report.model';

const page = (html: string) => parseReport(`<div class="container"><p>報表日期: 2026-12-24</p>${html}</div>`);
const HEATMAP = '<h2>📅 月度報酬熱圖</h2><table><tr><th>月份</th><th>月報酬</th></tr><tr><td>2026-12</td><td>+1.2%</td></tr></table>';
const HOLDINGS = '<h2>📦 模擬帳戶目前持股</h2><table><tr><th>股票</th><th>模擬進場日</th></tr><tr><td>3661</td><td>2026-12-07</td></tr></table>';
const RANKING = '<h2>法人籌碼排行（外資）</h2><p>排行</p>';

/** 策略報表 */
const REPORT = page(`<h2>績效總覽</h2><p>總覽</p>
  <h2>今日 AI 交易執行單</h2><table><tr><th>股票代號</th><th>操作狀態</th></tr><tr><td>3529</td><td>🟢 #1</td></tr></table>
  ${HOLDINGS}${RANKING}<h2>以後新增的段落</h2><p>新的</p>
  <h2>最近交易紀錄 (最新 20 筆)</h2><table><tr><th>股票</th><th>進場日</th><th>出場日</th><th>進場價</th><th>出場價</th><th>觸發原因</th><th>持有天數</th><th>報酬率</th></tr>
    <tr><td>3529</td><td>2026-12-07</td><td>2026-12-21</td><td>2850.0</td><td>3815.0</td><td>🟢 停利</td><td>10天</td><td>+33.1%</td></tr></table>${HEATMAP}`);
/** 模擬頁：順序和欄位名稱都不同，也沒有每月報酬和模擬持股 */
const PAPER = page(`<h2>策略摘要（全期）</h2><table><tr><th>策略</th><th>年化</th><th>MDD</th></tr><tr><td>GUARD</td><td>+36.7%</td><td>-28.6%</td></tr></table>
  <h2>選哪個策略？</h2><table><tr><th>市場情境</th><th>原因</th></tr><tr><td>盤整</td><td>減碼保護</td></tr></table>
  <h2>今日訊號（GUARD）</h2><p>🟢 來源：orders_guard_latest.json</p><h3>🟢</h3><table><tr><th>股票</th><th>參考進場</th><th>停損</th><th>執行日</th></tr><tr><td>3529&nbsp;力旺</td><td>3670.0</td><td>2666.375</td><td>2026-12-28</td></tr></table>
  ${RANKING}<h2>GUARD 過去兩個月</h2><table><tr><th>股票</th><th>進場日</th><th>出場日</th><th>進場價</th><th>出場價</th><th>損益</th><th>原因</th><th>持有</th></tr>
    <tr><td>1101&nbsp;台泥</td><td>2026-10-21</td><td>2026-11-20</td><td>27.1</td><td>24.52</td><td>-10.1%</td><td>🔴</td><td>20</td></tr></table>`);

const titles = (report: ReturnType<typeof page>) => report.sections.map((s) => s.title);
const tableOf = (report: ReturnType<typeof page>, title: string): ReportTable => {
  const block = report.sections.find((s) => s.title.includes(title))?.blocks.find((b) => b.kind === 'table');
  if (block?.kind !== 'table') throw new Error(`${title} 沒有表格`);
  return block.table;
};
const rowOf = (table: ReportTable) => table.rows[0].cells.map(cellText);

describe('arrangeReport', () => {
  it('策略頁和模擬頁的段落順序、名稱一樣；沒看過的段落排最後', () => {
    expect(titles(arrangeReport(REPORT))).toEqual(['每月報酬', '今日 AI 交易執行單', '模擬帳戶目前持股', '最近交易紀錄（最新 20 筆）', '績效總覽', '法人籌碼排行（外資）', '以後新增的段落']);
    expect(titles(arrangeReport(PAPER, REPORT))).toEqual(['每月報酬', '今日 AI 交易執行單', '模擬帳戶目前持股', '最近交易紀錄（過去兩個月）', '策略摘要（全期）', '選哪個策略？', '法人籌碼排行（外資）']);
  });

  it('報表有附資金曲線的資料，就用網站的圖代替圖片，並加上回撤；沒有就照舊', () => {
    const section = (extra = '') => arrangeReport(page(`<h2>📈 資金曲線 vs Benchmark</h2><img src="chart.png" alt="圖">${extra}`)).sections[0];
    const data = { labels: ['a', 'b', 'c'], series: [{ name: 'GUARD', values: [100, 75, 120] }, { name: '0050', values: [null, 100, 50] }] };
    const { title, blocks } = section(`<script type="application/json" id="equityCurve">${JSON.stringify(data)}</script>`);
    expect(title).toBe('資金曲線（和 0050 比）');
    expect(blocks.map((b) => b.kind)).toEqual(['chart', 'heading', 'chart']);
    const [, , drawdown] = blocks;
    expect(drawdown.kind === 'chart' && drawdown.chart.series.map((s) => s.values)).toEqual([[0, -25, 0], [null, 0, -50]]);
    expect(section().blocks.map((b) => b.kind)).toEqual(['image']);
  });

  it('買賣紀錄的欄位名稱、順序、寫法都一樣', () => {
    const report = tableOf(arrangeReport(REPORT), '最近交易紀錄');
    const paper = tableOf(arrangeReport(PAPER, REPORT), '最近交易紀錄');
    expect(paper.head).toEqual(report.head);
    expect(rowOf(paper)).toEqual(['1101', '2026-10-21', '2026-11-20', '27.10', '24.52', '🔴', '20天', '-10.1%']);
    expect(rowOf(report)).toEqual(['3529', '2026-12-07', '2026-12-21', '2850.0', '3815.0', '🟢 停利', '10天', '+33.1%']);
  });

  it('模擬頁的英文縮寫換成和策略頁一樣的名稱，太長的股價縮短', () => {
    const report = arrangeReport(PAPER, REPORT);
    expect(tableOf(report, '策略摘要').head).toEqual(['策略', '年化報酬率', '最大回撤']);
    expect(rowOf(tableOf(report, '執行單'))).toEqual(['3529', '3670.0', '2666.4', '2026-12-28']);
    expect(tableOf(report, '選哪個策略').head).toEqual(['市場情境', '原因']); // 不是賣出的原因，不能改
  });

  it('沒有標題列的說明表，內容照樣留著', () => {
    const table = tableOf(arrangeReport(page('<h2>近 30 日歷史買進訊號</h2><table><tbody><tr><td>計數方式</td><td>天數</td></tr></tbody></table>')), '近 30 日');
    expect(rowOf(table)).toEqual(['計數方式', '天數']);
  });

  it('讀不到策略報表時，模擬頁照樣顯示自己有的', () => {
    expect(titles(arrangeReport(PAPER))).toEqual(['今日 AI 交易執行單', '最近交易紀錄（過去兩個月）', '策略摘要（全期）', '選哪個策略？', '法人籌碼排行（外資）']);
  });

  it('接著補說明：兩種頁面都寫「訊號，還沒成交」，還抱著的看模擬持股；不顯示檔名', () => {
    const report = clarifyReport(arrangeReport(PAPER, REPORT));
    const text = report.sections.flatMap((s) => [s.title, ...s.blocks.flatMap((b) => (b.kind === 'text' ? b.runs.map((r) => r.text) : []))]).join('');
    expect(text).toContain('今日 AI 交易執行單（訊號，還沒成交）');
    expect(text).toContain('還抱著的在「模擬帳戶目前持股」');
    expect(text).not.toContain('orders_guard_latest');
  });
});
