import { ACCOUNT_COLUMN, clarifyReport, reportDate } from './clarify-report';
import { cellText, parseReport } from './report-parser';
import type { PlanData } from '../models/plan.model';
import type { ReportSection } from '../models/report.model';

/** holdings 有給＝新版報表（多了模擬帳戶那一段） */
const build = (holdings = '') =>
  clarifyReport(
    parseReport(`<div class="container">
  <p>報表日期: 2026-12-23</p>
  <h2>🚀 今日 AI 交易執行單</h2>
  <p>信號基於昨日收盤產生，建議於明日開盤價附近掛單進場。</p>
  <table><tr><th>股票代號</th><th>操作狀態</th><th>歷史績效</th></tr>
    <tr><td>3529</td><td>🟢 #1</td><td>歷史 23 筆</td></tr>
    <tr><td>6285</td><td>🟢 #2</td><td>歷史 11 筆</td></tr>
    <tr><td>1519</td><td>🟢 #3</td><td>歷史 22 筆</td></tr>
    <tr><td>2379</td><td>🟡</td><td>-</td></tr></table>
  ${holdings}
  <h2>📜 最近交易紀錄 (最新 20 筆)</h2>
  <table><tr><th>股票</th><th>進場日</th><th>出場日</th><th>觸發原因</th><th>報酬率</th></tr>
    <tr><td>3529</td><td>2026-12-07</td><td>2026-12-21</td><td>🟢 停利</td><td>+33.1%</td></tr>
    <tr><td>3529</td><td>2026-09-24</td><td>2026-10-22</td><td>🔴 停損</td><td>-22.0%</td></tr>
    <tr><td>1519</td><td>2026-08-10</td><td>2026-09-14</td><td>⚪ 時間到期</td><td>-3.0%</td></tr></table>
  <h2>📋 今日訊號</h2>
  <table><tr><th>股票</th><th>參考進場</th><th>執行日</th></tr><tr><td>3529 力旺</td><td>3785.0</td><td>2026-12-24</td></tr></table>
  <h2>其他</h2><p>不用改的段落</p>
</div>`),
  );

const HOLDINGS = `<h2>📦 模擬帳戶目前持股</h2><p>2026-12-23 模擬進場：6285；模擬出場：無；收盤後持有 2 檔。</p>
  <table><tr><th>股票</th><th>模擬進場日</th><th>進場價</th><th>今日收盤</th><th>目前損益</th></tr>
    <tr><td>6285</td><td>2026-12-23</td><td>280.0</td><td>282.0</td><td>+0.7%</td></tr>
    <tr><td>1519</td><td>2026-12-10</td><td>600.0</td><td>590.0</td><td>-1.7%</td></tr></table>`;

const textOf = (s: ReportSection) =>
  s.blocks.flatMap((b) => (b.kind === 'text' ? [b.runs.map((r) => r.text).join('')] : [])).join('|');

const accountsOf = (s: ReportSection) => {
  const block = s.blocks.find((b) => b.kind === 'table');
  if (block?.kind !== 'table') return [];
  const column = block.table.head.indexOf(ACCOUNT_COLUMN);
  return block.table.rows.map((r) => cellText(r.cells[column]));
};

describe('clarifyReport', () => {
  it('大盤空頭時，執行單直接寫現在會減碼或不買；模擬頁沒有大盤狀態，看同一個策略的報表', () => {
    const regime = (value: string) => `<h2>大盤環境診斷</h2><div class="stats"><div class="stat-card"><div class="label">大盤 Regime</div><div class="value">${value}</div></div></div>`;
    const parse = (html: string) => parseReport(`<div class="container"><p>報表日期: 2026-12-24</p>${html}</div>`);
    const signals = '<h2>今日訊號</h2><table><tr><th>股票</th><th>執行日</th></tr><tr><td>3529</td><td>2026-12-28</td></tr></table>';
    const weak = '現在大盤在季線下，照它的規則會減碼或不買';
    expect(textOf(clarifyReport(parse(signals + regime('🔴 空頭'))).sections[0])).toContain(weak);
    expect(textOf(clarifyReport(parse(signals), parse(regime('🔴 空頭'))).sections[0])).toContain(weak);
    expect(textOf(clarifyReport(parse(signals + regime('🟢 多頭'))).sections[0])).not.toContain('現在大盤');
    expect(textOf(clarifyReport(parse(signals)).sections[0])).toContain('大盤在季線下、開盤跳空太大時，常常不會買');
  });

  it('有 0050 的均線時，直接寫下個交易日會不會買；日期不同的不用', () => {
    const html = '<div class="container"><p>報表日期: 2026-12-23</p><h2>今日訊號</h2><table><tr><th>股票</th><th>執行日</th></tr><tr><td>3529</td><td>2026-12-24</td></tr></table></div>';
    const report = parseReport(html);
    const note = (close: number, dataDate = '2026/12/23') => textOf(clarifyReport(report, report, { dataDate, market: { close, average: 100, average20: 90 } } as PlanData).sections[0]);
    expect(note(89)).toContain('大盤在 20 日線和 60 日線下，照它的規則，下個交易日不會買新的');
    expect(note(95)).toContain('照它的規則最多只買平常的四成');
    expect(note(101)).toContain('照它的規則會買');
    expect(note(89, '2026/12/22')).not.toContain('不會買新的');
    expect(note(89)).toContain('停利、停損是用今天的收盤價算的');
  });

  it('已經抱著的排進名單，寫不會再買，並列出它自己的停利停損；模擬頁也一樣', () => {
    const holdings = '<h2>📦 模擬帳戶目前持股</h2><table><tr><th>股票</th><th>模擬進場日</th><th>進場價</th><th>目前損益</th><th>停利價</th><th>停損價</th></tr><tr><td>1519</td><td>2026-12-10</td><td>600.0</td><td>-1.7%</td><td>729.6</td><td>467.9</td></tr></table>';
    const held = '已持有，不會再買12/10 買進 -1.7%它的停利 729.6、停損 467.9';
    expect(accountsOf(build(holdings).sections[0])[2]).toBe(held);
    const paper = clarifyReport(parseReport(`<div class="container"><p>報表日期: 2026-12-23</p><h2>今日訊號</h2><table><tr><th>股票</th><th>執行日</th></tr><tr><td>1519</td><td>2026-12-24</td></tr><tr><td>2330</td><td>2026-12-24</td></tr></table>${holdings}</div>`));
    expect(accountsOf(paper.sections[0])).toEqual([held, '沒有買']);
  });

  it('近 7 日出場從報表日往回算，太久以前的不列；和規則不同的說明換成對的', () => {
    const page = (day: string) => clarifyReport(parseReport(`<div class="container"><p>報表日期: 2026-12-24</p><h2>今日訊號</h2><table><tr><th>股票</th><th>執行日</th></tr><tr><td>1519</td><td>2026-12-28</td></tr></table><h3>🔴</h3><table><tr><th>股票</th><th>出場日</th></tr><tr><td>1101</td><td>${day}</td></tr></table><h2>近 30 日</h2><table><tr><td>Regime 閘</td><td>弱勢日策略不進場</td></tr><tr><td>計數方式</td><td>照舊</td></tr></table></div>`)).sections;
    expect(textOf(page('2026-11-20')[0])).toContain('近 7 日沒有賣出');
    expect(textOf(page('2026-12-17')[0])).not.toContain('沒有賣出');
    const table = page('2026-12-17')[1].blocks.find((b) => b.kind === 'table')!;
    expect(table.kind === 'table' && table.table.rows.map((r) => cellText(r.cells[1]))).toEqual([jasmine.stringContaining('策略在 60 日線下也可能買') as unknown as string, '照舊']);
  });

  it('報表原文的標題有表情符號也對得到；和成績不符的「最穩健」拿掉', () => {
    const html = '<div class="container"><p>報表日期: 2026-12-24</p><h2>📋 說明</h2><table><tr><th>項目</th><th>內容</th></tr><tr><td>⚠️ 與上方差異</td><td>今日訊號是新買進（已排除持倉）</td></tr><tr><td>GUARD<br>弱勢去風險，不加碼，最穩健</td><td>-28.6%</td></tr></table></div>';
    const table = clarifyReport(parseReport(html)).sections[0].blocks.find((b) => b.kind === 'table')!;
    const text = table.kind === 'table' ? table.table.rows.map((r) => r.cells.map(cellText).join()).join() : '';
    expect(text).toContain('已經持有的也會列');
    expect(text).not.toContain('已排除持倉');
    expect(text).toContain('弱勢去風險，不加碼');
    expect(text).not.toContain('最穩健');
  });

  it('拿掉新聞欄（來源停更，每檔都是中性），其他欄不受影響', () => {
    const html = '<div class="container"><p>報表日期: 2026-12-23</p><h2>執行單</h2><table><tr><th>股票代號</th><th>操作狀態</th><th>📰 新聞</th><th>🏛️ 籌碼</th></tr><tr><td>2330</td><td>🟢 #1</td><td>⚪ 中性</td><td>🟢 大買</td></tr></table></div>';
    const block = clarifyReport(parseReport(html)).sections[0].blocks.find((b) => b.kind === 'table')!;
    if (block.kind !== 'table') throw new Error();
    expect(block.table.head).toEqual(['股票代號', ACCOUNT_COLUMN, '操作狀態', '籌碼']);
    expect(block.table.rows[0].cells.map(cellText)).toEqual(['2330', '未確認', '🟢 #1', '🟢 大買']);
  });

  it('執行單標明只是名單，並換掉原本說法不清的那句', () => {
    const [plan] = build().sections;
    expect(plan.title).toBe('今日 AI 交易執行單（訊號，還沒成交）');
    expect(textOf(plan)).toContain('依 2026-12-23 收盤的評分排出來的名單，不是買進建議，也不代表已經買了');
    expect(textOf(plan)).not.toContain('昨日收盤');
  });

  it('有持股資料時，標出今天買進、持有中、已賣出、沒有買', () => {
    const [plan, holdings, trades] = build(HOLDINGS).sections;
    expect(accountsOf(plan)).toEqual([
      '已賣出12/07～12/21 停利 +33.1%',
      '今天買進280.0 元',
      '持有中12/10 買進 -1.7%',
      '沒有買',
    ]);
    expect(textOf(holdings)).toContain('收盤後持有 2 檔');
    expect(textOf(holdings)).toContain('可能和昨天列的不同，不要照著買賣');
    expect(textOf(trades)).toContain('和昨天列的不一樣是正常的');
    expect(textOf(trades)).toContain('還抱著的在「模擬帳戶目前持股」');
  });

  it('舊報表沒有持股資料，不亂猜有沒有買', () => {
    const [plan, trades] = build().sections;
    expect(accountsOf(plan).slice(0, 2)).toEqual(['已賣出12/07～12/21 停利 +33.1%', '未確認']);
    expect(textOf(trades)).toContain('還抱著的不會出現');
  });

  it('模擬頁的今日訊號也有說明，其他段落不變', () => {
    const report = build();
    expect(reportDate(report)).toBe('2026-12-23');
    expect(textOf(report.sections[2])).toContain('不是買進建議');
    expect(textOf(report.sections[3])).toBe('不用改的段落');
  });
});
