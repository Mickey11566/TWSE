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
    const held = '已持有，賣掉前不會再買12/10 買進 -1.7%它的停利 729.6、停損 467.9';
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
    expect(textOf(holdings)).toContain('過去的買賣固定不變，每天只往後加');
    expect(textOf(trades)).toContain('過去的買賣固定不變');
    expect(textOf(trades)).toContain('還抱著的在「模擬帳戶目前持股」');
  });

  describe('下個交易日預告', () => {
    const page = (entry: string, date = '2026-12-31') =>
      parseReport(`<div class="container"><p>報表日期: ${date}</p><h2>🚀 今日 AI 交易執行單</h2>
        <table><tr><th>股票代號</th><th>操作狀態</th></tr><tr><td>3529</td><td>🟢 #1</td></tr><tr><td>6285</td><td>🟢 #2</td></tr></table>
        <script type="application/json" id="nextEntry">${entry}</script></div>`);
    const weak = { dataDate: '2026/12/31', market: { close: 95, average: 100, average20: 90 } } as PlanData;
    const first = (entry: object) => {
      const report = page(JSON.stringify(entry));
      return clarifyReport(report, report, weak).sections[0];
    };

    it('要買的寫在最上面，名單上也標出來', () => {
      const section = first({ date: '2027-01-04', codes: ['3529'], reason: '', nextOpen: null });
      const [top] = section.blocks;
      expect(top.kind === 'text' && top.isKey).toBe(true);
      expect(textOf(section)).toContain('下個交易日 01/04（一）：模擬預計開盤買 1 檔。3529。');
      expect(accountsOf(section)).toEqual(['預計 01/04（一）買進', '未確認']);
    });

    it('不買的寫原因和最快哪天；不再另外寫「最多買四成」', () => {
      const text = textOf(first({ date: '2027-01-04', codes: [], reason: 'drawdown', nextOpen: '2027-01-08' }));
      expect(text).toContain('模擬不會買。模擬帳戶離最高點跌超過 10%，照規則每 5 個交易日只開放買一天；照目前狀況估計，01/08（五）才會開放，那天大盤也要符合條件。');
      expect(text).not.toContain('四成');
      expect(textOf(first({ date: '2027-01-04', codes: [], reason: 'market', nextOpen: null }))).toContain('大盤在 20 日線和 60 日線下，照規則不買。');
      expect(textOf(first({ date: '2027-01-04', codes: [], reason: 'full', nextOpen: null }))).toContain('有持股賣掉才可能買。持股名額滿了。當天有持股碰到停利、停損而賣掉時，才可能補買');
    });

    it('手上有的到期賣出又買回，留著原本的買進資料', () => {
      const report = page(JSON.stringify({ date: '2027-01-04', codes: ['3529'], reason: '', nextOpen: null }) + '</script><h2>模擬帳戶目前持股</h2><table><tr><th>股票</th><th>模擬進場日</th><th>進場價</th><th>目前損益</th><th>停利價</th><th>停損價</th></tr><tr><td>3529</td><td>2026-12-01</td><td>100.0</td><td>+1.0%</td><td>120.0</td><td>90.0</td></tr></table><script>');
      expect(accountsOf(clarifyReport(report).sections[0])[0]).toBe('預計 01/04（一）到期賣出再買回12/01 買進 +1.0%它的停利 120.0、停損 90.0');
    });

    it('回撤只超過一點點時不說死；已經縮回來的寫暫停還沒數完', () => {
      const entry = { date: '2027-01-04', codes: [], reason: 'drawdown', nextOpen: '2027-01-08' };
      expect(textOf(first({ ...entry, mayRecover: true }))).toContain('當天漲回 10% 以內就可能會買');
      expect(textOf(first({ ...entry, reason: 'cooldown' }))).toContain('之前離最高點跌超過 10%，暫停的天數還沒數完；照目前狀況估計，01/08（五）才會開放');
    });

    it('模擬頁用同一個策略報表的預告；日期不同就不用', () => {
      const entry = JSON.stringify({ date: '2027-01-04', codes: ['3529'], reason: '', nextOpen: null });
      const paper = parseReport('<div class="container"><p>資料：2026-12-31</p><h2>今日訊號</h2><table><tr><th>股票</th><th>執行日</th></tr><tr><td>3529</td><td>2027-01-04</td></tr></table></div>');
      const [section] = clarifyReport(paper, page(entry)).sections;
      expect(textOf(section)).toContain('模擬預計開盤買 1 檔');
      expect(section.blocks.some((b) => b.kind === 'table' && b.table.head.includes('執行日'))).toBe(false);
      expect(section.blocks.some((b) => b.kind === 'table' && b.table.order?.includes('評分高的在上面'))).toBe(true);
      expect(textOf(clarifyReport(paper, page(entry, '2026-12-30')).sections[0])).not.toContain('預計');
    });

    for (const entry of ['', 'null', '{"date":"x","codes":[]}', '{"date":"2027-01-04","codes":[],"reason":"","nextOpen":null}']) it(`格式不對就當作沒有：${entry}`, () => {
      const report = page(entry);
      expect(report.nextEntry).toBeUndefined();
      expect(textOf(clarifyReport(report, report, weak).sections[0])).toContain('最多只買平常的四成');
    });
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
