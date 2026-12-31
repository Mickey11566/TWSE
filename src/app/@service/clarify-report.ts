import { newestFirst } from './newest-first';
import { cellText } from './report-parser';
import { shortDate } from './trading-days';
import type { PlanData } from '../models/plan.model';
import type { NextEntry, NoEntryReason, Report, ReportBlock, ReportSection, ReportTable, TextRun, Tone } from '../models/report.model';

/** 執行單多出來的一欄：這檔在回測模擬裡到底有沒有買 */
export const ACCOUNT_COLUMN = '模擬有沒有買';

/** 「近 7 日出場」只列報表日往回 7 天內的；報表自己是從最後一筆出場往回算，很久沒賣就會列出一個月前的 */
const RECENT_SELL_DAYS = 7;

/** 報表裡和實際規則不同的說明：第一格的字 → 改成這句 */
const CORRECTIONS: Record<string, string> = {
  'Regime 閘': '只算大盤在 60 日線上（0050 > 60MA）的日子。策略在 60 日線下也可能買，最多平常的四成，那些不會列在這裡。',
  與上方差異: '「今日訊號」是當天評分最高的名單，已經持有的也會列。當日新入選的在這裡只有 1 天，可能不在 2 次以上的名單裡，兩者算法不同。',
};

/** 報表說 GUARD「最穩健」，但放到 2008～2026 年，它的回撤是三個策略裡最大的，所以拿掉 */
const WRONG_CLAIM = '，最穩健';

/** 回測模擬裡某檔股票的現況 */
interface Account {
  text: string;
  /** 第二行：日期與損益 */
  detail?: string;
  tone: Tone;
  /** 還抱著的：它自己的停利、停損；和執行單上重新算的不一樣，要看這組 */
  exits?: string;
  /** 預告要買的 */
  isNext?: boolean;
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
 * @param plan 操作單的資料，裡面有 0050 的均線；還沒讀到是 null
 */
export function clarifyReport(report: Report, source: Report = report, plan: PlanData | null = null): Report {
  const date = reportDate(report);
  const next = reportDate(source) === date ? source.nextEntry : undefined;
  const market = plan?.dataDate?.replaceAll('/', '-') === date ? plan.market : null;
  const signals = next ? [previewNote(next), signalNote(date)] : [signalNote(date, marketNote(isMarketWeak(source), market))];
  const accounts = simulatedAccounts(report, date);
  for (const code of next?.codes ?? []) {
    // 手上有的也在預告裡：抱滿天數，當天賣掉又買回來；原本的買進資料和停利停損要留著
    const held = accounts.get(code)?.exits ? accounts.get(code) : undefined;
    accounts.set(code, { ...held, text: `預計 ${dayOf(next!.date)}${held ? '到期賣出再買回' : '買進'}`, tone: 'up', isNext: true });
  }
  const hasHoldings = holdingsOf(report) !== null;
  return { ...report, sections: report.sections.map((s) => {
    const section = newestFirst(clarifySection({ ...s, blocks: s.blocks.map(dropClaim) }, date, signals, accounts, hasHoldings));
    // 預告已經寫了哪天會不會買，每檔都寫「執行日」會互相矛盾；排序說明要靠這一欄，所以最後才拿掉
    return next ? { ...section, blocks: section.blocks.map((b) => dropColumn(b, '執行日')) } : section;
  }) };
}

function clarifySection(
  section: ReportSection,
  date: string,
  signals: ReportBlock[],
  accounts: Map<string, Account>,
  hasHoldings: boolean,
): ReportSection {
  if (hasColumn(section, '操作狀態')) {
    const other: Account = { text: hasHoldings ? '沒有買' : '未確認', tone: '' };
    const blocks = section.blocks
      .filter((b) => b.kind !== 'text')
      .map((b) => addAccountColumn(dropColumn(b, '新聞'), accounts, other));
    return { title: `${section.title}（訊號，還沒成交）`, blocks: [...signals, ...blocks] };
  }
  if (hasColumn(section, '執行日')) {
    // 「來源：orders_….json」是給工程師看的
    const blocks = section.blocks
      .filter((b) => !(b.kind === 'text' && b.runs.some((r) => r.text.includes('來源：orders'))))
      .map((b) => (b.kind === 'table' && b.table.head.includes('執行日') ? addAccountColumn(b, accounts, { text: hasHoldings ? '沒有買' : '未確認', tone: '' }) : recentSells(b, date)));
    return { title: `${section.title}（訊號，還沒成交）`, blocks: [...signals, ...blocks] };
  }
  if (hasColumn(section, '出場日') && hasColumn(section, '進場日')) {
    return { ...section, blocks: [tradeNote(hasHoldings), ...section.blocks] };
  }
  if (section.title.includes('模擬帳戶')) return { ...section, blocks: [HOLDINGS_NOTE, ...section.blocks] };
  if (tablesOf(section).some((t) => t.rows.some((row) => cellText(row.cells[0]) in CORRECTIONS))) return { ...section, blocks: section.blocks.map(correctBlock) };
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

/**
 * 照策略的規則，下個交易日最多買平常的幾成：0050 收盤和 60 日線、20 日線比，四種情況
 * （wocker 的 strategy/event_backtest.py，三個策略的 regime-floor 都是 0）
 */
function entryLimit({ close, average, average20 }: PlanData['market']): TextRun[] {
  if (!average20) return [];
  const [isAbove60, isAbove20] = [close > average, close > average20];
  if (isAbove60 && isAbove20) return [run('大盤在 20 日線和 60 日線上，照它的規則會買；開盤跳空太大時還是可能不買。')];
  if (isAbove60) return [run('大盤跌破 20 日線，照它的規則最多只買平常的七成', true), run('。')];
  if (isAbove20) return [run('大盤在 60 日線下，照它的規則最多只買平常的四成', true), run('。')];
  return [run('大盤在 20 日線和 60 日線下，照它的規則，下個交易日不會買新的', true), run('。')];
}

/** 2027-01-04 → 01/04（一） */
const dayOf = (date: string) => shortDate(date.replaceAll('-', '/'));

/** 持股滿了、錢不夠或沒有合格的，當天只要有一檔賣掉就會補買；前一晚不會知道 */
const REFILL = '當天有持股碰到停利、停損而賣掉時，才可能補買：常常是買回剛賣的那檔，或名單上排前面、還沒持有的。';
const ONLY_IF_SOLD: (NoEntryReason | '')[] = ['full', 'cash', 'none'];

/** 沒有要買的原因 */
function noEntryText({ reason, nextOpen, mayRecover }: NextEntry): string {
  const reopen = nextOpen ? `；照目前狀況估計，${dayOf(nextOpen)}才會開放，那天大盤也要符合條件` : '';
  switch (reason) {
    case 'drawdown': return `模擬帳戶離最高點跌超過 10%，照規則每 5 個交易日只開放買一天${reopen}。${mayRecover ? '不過只超過一點點，當天漲回 10% 以內就可能會買。' : ''}`;
    case 'cooldown': return `之前離最高點跌超過 10%，暫停的天數還沒數完${reopen}。`;
    case 'losses': return `連續停損太多筆，照規則先暫停${reopen}。`;
    case 'full': return `持股名額滿了。${REFILL}`;
    case 'cash': return `有符合條件的股票，但剩下的現金不夠買。${REFILL}開盤價或 VIX 變動時，也可能剛好夠買。`;
    case 'market': return '大盤在 20 日線和 60 日線下，照規則不買。';
    case 'vix': return '美股恐慌指數（VIX）在 28～33 之間，照規則不買；今晚美股收盤後如果離開這個範圍，還是可能會買。';
    default: return `沒有符合條件的股票。${REFILL}`;
  }
}

/** 下個交易日預告：會不會買、買哪幾檔，寫在名單最上面 */
function previewNote(next: NextEntry): ReportBlock {
  const day = dayOf(next.date);
  if (!next.codes.length) return { kind: 'text', isKey: true, runs: [run(`下個交易日 ${day}：${ONLY_IF_SOLD.includes(next.reason) ? '有持股賣掉才可能買' : next.mayRecover || next.reason === 'vix' ? '模擬可能不買' : '模擬不會買'}。`, true), run(noEntryText(next)), run('下面的名單只是評分排名。')] };
  const stocks = next.codes.flatMap((code, i) => [...(i ? [run('、')] : []), { ...run(code, true), code }]);
  return { kind: 'text', isKey: true, runs: [run(`下個交易日 ${day}：模擬預計開盤買 ${next.codes.length} 檔。`, true), ...stocks, run('。開盤跳空太大、前一晚美股大變動，或當天有持股停利停損時，實際買的可能不同。')] };
}

/** 報表沒有預告時，用大盤的狀況大概說明會不會買 */
function marketNote(isWeak: boolean, market0050?: PlanData['market'] | null): TextRun[] {
  const limit = market0050 ? entryLimit(market0050) : [];
  const unknown = isWeak ? [run('現在大盤在季線下，照它的規則會減碼或不買', true), run('。')] : [run('大盤在季線下、開盤跳空太大時，常常不會買。')];
  return limit.length ? limit : unknown;
}

/** 執行單只是評分排名：大盤弱的時候照樣會列綠燈，但策略自己會減碼或不買 */
function signalNote(date: string, market: TextRun[] = []): ReportBlock {
  return {
    kind: 'text',
    runs: [
      run(`${date ? `依 ${date} 收盤` : '依最新收盤'}的評分排出來的名單，`),
      run('不是買進建議，也不代表已經買了', true),
      run('。'),
      ...market,
      run('停利、停損是用今天的收盤價算的，真的買進時要用買進價重算。'),
    ],
  };
}

const tradeNote = (hasHoldings: boolean): ReportBlock =>
  note(
    '這是回測模擬的買賣，',
    '沒有真的下單',
    `。過去的買賣固定不變，每天只往後加（2026/12/28 起；以前股價每天重抓，紀錄會換版本）。後來有除權息的，進出場價會跟著換算，報酬率不變。只列已經賣出的，${hasHoldings ? '還抱著的在「模擬帳戶目前持股」' : '還抱著的不會出現'}。`,
  );

function note(before: string, bold: string, after: string): ReportBlock {
  return { kind: 'text', runs: [run(before), run(bold, true), run(after)] };
}

const HOLDINGS_NOTE: ReportBlock = note(
  '這是模擬帳戶，沒有真的下單，',
  '不要照著買賣',
  '。過去的買賣固定不變，每天只往後加；下面的「歷史核對」就是拿這次重算的和上次公布的比。',
);

/** 拿掉一欄。新聞分數的來源 2025/11 起就沒有更新，每檔都是「中性」，留著會讓人以為真的沒有消息 */
function dropColumn(block: ReportBlock, head: string): ReportBlock {
  const column = block.kind === 'table' ? block.table.head.indexOf(head) : -1;
  if (block.kind !== 'table' || column < 0) return block;
  const drop = <T>(items: T[]): T[] => items.filter((_, i) => i !== column);
  const rows = block.table.rows.map((row) => ({ ...row, cells: drop(row.cells) }));
  return { ...block, table: { ...block.table, head: drop(block.table.head), numeric: drop(block.table.numeric), rows } };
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
      ...(h['停利價'] && { exits: `它的停利 ${h['停利價']}、停損 ${h['停損價']}` }),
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

/** 「近 7 日出場」拿掉太久以前的；都沒有就寫沒有 */
function recentSells(block: ReportBlock, date: string): ReportBlock {
  if (block.kind !== 'table' || !block.table.head.includes('出場日')) return block;
  const column = block.table.head.indexOf('出場日');
  const from = new Date(Date.parse(date) - RECENT_SELL_DAYS * 86_400_000).toISOString().slice(0, 10);
  const rows = block.table.rows.filter((row) => cellText(row.cells[column]) >= from);
  return rows.length ? { ...block, table: { ...block.table, rows } } : { kind: 'text', runs: [run(`近 ${RECENT_SELL_DAYS} 日沒有賣出。`)] };
}

/** 說明和實際規則不同的那幾列，換成對的 */
function dropClaim(block: ReportBlock): ReportBlock {
  if (block.kind !== 'table') return block;
  const rows = block.table.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, runs: cell.runs.map((r) => ({ ...r, text: r.text.replace(WRONG_CLAIM, '') })) })) }));
  return { ...block, table: { ...block.table, rows } };
}

function correctBlock(block: ReportBlock): ReportBlock {
  if (block.kind !== 'table') return block;
  const rows = block.table.rows.map((row) => {
    const text = CORRECTIONS[cellText(row.cells[0])];
    return text ? { ...row, cells: [row.cells[0], { ...row.cells[1], runs: [run(text)] }] } : row;
  });
  return { ...block, table: { ...block.table, rows } };
}

/** 在股票代號右邊加一欄（手機不用滑動就看得到），標出這檔在模擬裡有沒有買 */
function addAccountColumn(block: ReportBlock, accounts: Map<string, Account>, other: Account): ReportBlock {
  if (block.kind !== 'table') return block;
  const insert = <T>([first, ...rest]: T[], item: T): T[] => [first, item, ...rest];
  const status = block.table.head.indexOf('操作狀態');
  const rows = block.table.rows.map((row) => {
    const { text, detail, tone, exits, isNext } = accounts.get(cellText(row.cells[0])) ?? other;
    // 已經抱著的，排名再前面也不會再買；執行單上的停利、停損是重新算的，和手上那筆不同
    const isSelected = status < 0 || cellText(row.cells[status]).includes('🟢');
    const isHeld = !!exits && isSelected;
    const runs: TextRun[] = [{ text: isHeld && !isNext ? '已持有，賣掉前不會再買' : text, tone, bold: tone !== '' }];
    for (const line of [detail, isHeld ? exits : undefined]) if (line) runs.push({ text: line, tone: '', bold: false, br: true });
    return { ...row, cells: insert(row.cells, { runs, tone: '' as Tone }) };
  });
  const { head, numeric } = block.table;
  return { ...block, table: { head: insert(head, ACCOUNT_COLUMN), numeric: insert(numeric, false), rows } };
}
