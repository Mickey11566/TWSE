import { newestFirst } from './newest-first';
import { cellText } from './report-parser';
import type { Report, ReportBlock, ReportSection, ReportTable, TextRun, Tone } from '../models/report.model';

/** 執行單多出來的一欄：這檔在回測模擬裡到底有沒有買 */
export const ACCOUNT_COLUMN = '模擬有沒有買';

/** 回測模擬裡某檔股票的現況 */
interface Account {
  text: string;
  /** 第二行：日期與損益 */
  detail?: string;
  tone: Tone;
}

/** 報表說明裡的日期，例如「報表日期: 2026-12-21」 */
export function reportDate(report: Report): string {
  const intro = report.intro.map((r) => r.text).join('');
  return /\d{4}-\d{2}-\d{2}/.exec(intro)?.[0] ?? '';
}

/**
 * 補上容易誤會的說明：執行單是「訊號」不是持股，交易紀錄是「模擬」不是真的下單；有日期的表格改成新的在上面。
 * 只改顯示的文字和順序，不動報表的數字
 * @param source 寫了大盤狀態的報表；模擬頁自己沒有，要給同一個策略的報表
 */
export function clarifyReport(report: Report, source: Report = report): Report {
  const date = reportDate(report);
  const signals = signalNote(date, isMarketWeak(source));
  const accounts = simulatedAccounts(report, date);
  const hasHoldings = holdingsOf(report) !== null;
  return { ...report, sections: report.sections.map((s) => newestFirst(clarifySection(s, date, signals, accounts, hasHoldings))) };
}

function clarifySection(
  section: ReportSection,
  date: string,
  signals: ReportBlock,
  accounts: Map<string, Account>,
  hasHoldings: boolean,
): ReportSection {
  if (hasColumn(section, '操作狀態')) {
    const other: Account = { text: hasHoldings ? '沒有買' : '未確認', tone: '' };
    const blocks = section.blocks
      .filter((b) => b.kind !== 'text')
      .map((b) => addAccountColumn(dropColumn(b, '新聞'), accounts, other));
    return { title: `${section.title}（訊號，還沒成交）`, blocks: [signals, ...blocks] };
  }
  if (hasColumn(section, '執行日')) {
    // 「來源：orders_….json」是給工程師看的
    const blocks = section.blocks.filter((b) => !(b.kind === 'text' && b.runs.some((r) => r.text.includes('來源：orders'))));
    return { title: `${section.title}（訊號，還沒成交）`, blocks: [signals, ...blocks] };
  }
  if (hasColumn(section, '出場日') && hasColumn(section, '進場日')) {
    return { ...section, blocks: [tradeNote(hasHoldings), ...section.blocks] };
  }
  if (section.title.includes('模擬帳戶')) return { ...section, blocks: [HOLDINGS_NOTE, ...section.blocks] };
  const months = section.blocks.find((b) => b.kind === 'heatmap');
  if (months?.kind === 'heatmap') {
    const from = [...months.rows].sort((a, b) => a.year.localeCompare(b.year))[0];
    const start = `${from.year}/${String(from.months.findIndex((v) => v !== null) + 1).padStart(2, '0')}`;
    const text = `紅底是賺、綠底是賠，顏色越深幅度越大（20% 以上同色）；最後一個月算到 ${date.replaceAll('-', '/')}。`;
    return { ...section, note: `${start} 起模擬，和同期 0050 比；最新的年份在上面`, blocks: [...section.blocks, { kind: 'text', runs: [{ text, tone: '', bold: false }] }] };
  }
  return section;
}

const run = (text: string, isBold = false): TextRun => ({ text, tone: '', bold: isBold });

/** 報表的「大盤環境診斷」寫 🔴 空頭，就是 0050 低於 60 日均線 */
export const isMarketWeak = (report: Report): boolean =>
  report.sections.some((s) => s.blocks.some((b) => b.kind === 'stats' && b.items.some((item) => item.label === '大盤 Regime' && item.value.includes('空頭'))));

/** 執行單只是評分排名：大盤弱的時候照樣會列綠燈，但策略自己會減碼或不買，所以把現在的狀況直接寫出來 */
function signalNote(date: string, isWeak: boolean): ReportBlock {
  const market = isWeak ? [run('現在大盤在季線下，照它的規則會減碼或不買', true), run('。')] : [run('大盤在季線下、開盤跳空太大時，常常不會買。')];
  return {
    kind: 'text',
    runs: [
      run(`${date ? `依 ${date} 收盤` : '依最新收盤'}的評分排出來的名單，`),
      run('不是買進建議，也不代表已經買了', true),
      run('。模擬要到下一個交易日開盤才決定買不買；'),
      ...market,
    ],
  };
}

const tradeNote = (hasHoldings: boolean): ReportBlock =>
  note(
    '這是回測模擬的買賣，',
    '沒有真的下單',
    `。每天都從頭重新模擬，股價只差千萬分之幾，後面選到的股票就可能整串不同，所以和昨天列的不一樣是正常的（SURGE PRO 實測 828 筆裡有 342 筆會換）。只列已經賣出的，${hasHoldings ? '還抱著的在「模擬帳戶目前持股」' : '還抱著的不會出現'}。`,
  );

function note(before: string, bold: string, after: string): ReportBlock {
  return { kind: 'text', runs: [run(before), run(bold, true), run(after)] };
}

const HOLDINGS_NOTE: ReportBlock = note(
  '這是今天從頭重新模擬的結果，',
  '可能和昨天列的不同，不要照著買賣',
  '。每天接著算、不會改寫的，請看「操作單」。',
);

/** 拿掉一欄。新聞分數的來源 2025/11 起就沒有更新，每檔都是「中性」，留著會讓人以為真的沒有消息 */
function dropColumn(block: ReportBlock, head: string): ReportBlock {
  const column = block.kind === 'table' ? block.table.head.indexOf(head) : -1;
  if (block.kind !== 'table' || column < 0) return block;
  const drop = <T>(items: T[]): T[] => items.filter((_, i) => i !== column);
  const rows = block.table.rows.map((row) => ({ ...row, cells: drop(row.cells) }));
  return { ...block, table: { head: drop(block.table.head), numeric: drop(block.table.numeric), rows } };
}

function tablesOf(section: ReportSection): ReportTable[] {
  return section.blocks.flatMap((b) => (b.kind === 'table' ? [b.table] : []));
}

function hasColumn(section: ReportSection, head: string): boolean {
  return tablesOf(section).some((t) => t.head.includes(head));
}

/** 表格的每一列轉成「欄位名稱 → 文字」 */
function records(table: ReportTable): Record<string, string>[] {
  return table.rows.map((row) => Object.fromEntries(table.head.map((h, i) => [h, cellText(row.cells[i])])));
}

/** 「模擬帳戶目前持股」的內容；舊報表沒有這一段時回傳 null，空手時是空陣列 */
function holdingsOf(report: Report): Record<string, string>[] | null {
  const section = report.sections.find((s) => s.title.includes('模擬帳戶'));
  return section ? tablesOf(section).flatMap(records) : null;
}

/** 2026-12-07 → 12/07 */
const shortDay = (date: string) => date.slice(5).replace('-', '/');

/** 每檔股票在模擬裡的現況：還抱著，或最近一次買賣 */
function simulatedAccounts(report: Report, date: string): Map<string, Account> {
  const accounts = new Map<string, Account>();
  for (const h of holdingsOf(report) ?? []) {
    const isToday = h['模擬進場日'] === date;
    accounts.set(h['股票'], {
      text: isToday ? '今天買進' : '持有中',
      detail: isToday ? `${h['進場價']} 元` : `${shortDay(h['模擬進場日'])} 買進 ${h['目前損益']}`,
      tone: 'up',
    });
  }
  const trades = report.sections.flatMap(tablesOf).filter((t) => t.head.includes('觸發原因') && t.head.includes('進場日'));
  for (const t of trades.flatMap(records)) {
    // 由新到舊排列，只留第一筆；還抱著的以持股為準
    if (accounts.has(t['股票'])) continue;
    const reason = t['觸發原因'].replace(/[^\p{Script=Han}]/gu, '');
    accounts.set(t['股票'], {
      text: '已賣出',
      detail: `${shortDay(t['進場日'])}～${shortDay(t['出場日'])} ${reason} ${t['報酬率']}`,
      tone: '',
    });
  }
  return accounts;
}

/** 在股票代號右邊加一欄（手機不用滑動就看得到），標出這檔在模擬裡有沒有買 */
function addAccountColumn(block: ReportBlock, accounts: Map<string, Account>, other: Account): ReportBlock {
  if (block.kind !== 'table') return block;
  const insert = <T>([first, ...rest]: T[], item: T): T[] => [first, item, ...rest];
  const rows = block.table.rows.map((row) => {
    const { text, detail, tone } = accounts.get(cellText(row.cells[0])) ?? other;
    const runs: TextRun[] = [{ text, tone, bold: tone !== '' }];
    if (detail) runs.push({ text: detail, tone: '', bold: false, br: true });
    return { ...row, cells: insert(row.cells, { runs, tone: '' as Tone }) };
  });
  const { head, numeric } = block.table;
  return { ...block, table: { head: insert(head, ACCOUNT_COLUMN), numeric: insert(numeric, false), rows } };
}
