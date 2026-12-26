import { cellText } from './report-parser';
import type { Report, ReportBlock, ReportChart, ReportSection, ReportTable } from '../models/report.model';

/**
 * 每個策略頁的段落順序，和「操作單」一樣：每月報酬、今天的名單、模擬持股、買賣紀錄，再來才是細節。
 * 用標題裡的字找；報表之後多出來、不在這裡的段落排最後面
 */
const ORDER = [
  '每月報酬', '交易執行單', '模擬帳戶', '最近交易紀錄', '績效總覽', '策略摘要', '資金曲線', '全期權益曲線', '近 90 天', '回撤深度', '滾動績效', '連續盈虧',
  '出場原因', '報酬分布', '個股績效', '大盤環境', '選哪個策略', '近 30 日', '法人籌碼',
];

/** 模擬頁沒有、要從同一個策略的報表搬過來的段落 */
const SHARED = ['月度報酬', '模擬帳戶'];

/** 同一種段落、同一種欄位，兩種報表的名稱不一樣，統一成一種 */
const TITLES: [RegExp, string][] = [
  [/^月度報酬熱圖$/, '每月報酬'],
  [/^資金曲線 vs Benchmark$/, '資金曲線（和 0050 比）'],
  [/^今日訊號（.+）$/, '今日 AI 交易執行單'],
  [/^最近交易紀錄 \((.+)\)$/, '最近交易紀錄（$1）'],
  [/^.+ 過去兩個月$/, '最近交易紀錄（過去兩個月）'],
];
const NAMES: Record<string, string> = {
  年化: '年化報酬率', MDD: '最大回撤', Sharpe: 'Sharpe Ratio', Sortino: 'Sortino Ratio', Calmar: 'Calmar Ratio', '波動率(年化)': '年化波動率',
};
/** 只用在買賣紀錄：「選哪個策略」也有「原因」欄，意思不同 */
const TRADE_NAMES: Record<string, string> = { 損益: '報酬率', 原因: '觸發原因', 持有: '持有天數' };
const PRICE_COLUMNS = ['參考進場', '停利', '停損', '進場價', '出場價'];
const TRADE_COLUMNS = ['股票', '進場日', '出場日', '進場價', '出場價', '觸發原因', '持有天數', '報酬率'];

/**
 * 把一個策略頁排成一致的樣子；只改名稱和順序，不動數字
 * @param strategy 同一個策略的報表；模擬頁自己沒有每月報酬和模擬持股，從這裡搬
 */
export function arrangeReport(report: Report, strategy: Report = report): Report {
  const has = (word: string) => report.sections.some((s) => s.title.includes(word));
  const shared = strategy.sections.filter((s) => SHARED.some((word) => s.title.includes(word) && !has(word)));
  const rank = ({ title }: ReportSection) => {
    const at = ORDER.findIndex((word) => title.includes(word));
    return at < 0 ? ORDER.length : at;
  };
  const sections = [...report.sections, ...shared].map(unifySection).sort((a, b) => rank(a) - rank(b));
  return { ...report, sections };
}

function unifySection({ title, blocks }: ReportSection): ReportSection {
  const [pattern, name] = TITLES.find(([p]) => p.test(title)) ?? [/$^/, ''];
  return { title: title.replace(pattern, name), blocks: drawCurve(blocks).map(unifyBlock) };
}

/** 報表有附資金曲線的資料時，用網站自己的圖代替報表的圖片，和模擬頁同一種；再多畫一張回撤 */
function drawCurve(blocks: ReportBlock[]): ReportBlock[] {
  const curve = blocks.find((b) => b.kind === 'chart');
  if (!curve || !blocks.some((b) => b.kind === 'image')) return blocks;
  return [...blocks.filter((b) => b.kind !== 'image'), { kind: 'heading', text: '回撤' }, { kind: 'chart', chart: drawdownOf(curve.chart) }];
}

/** 每天離之前的最高點跌了多少 % */
export function drawdownOf(chart: ReportChart): ReportChart {
  const series = chart.series.map((s) => {
    let peak = 0;
    const values = s.values.map((v) => (v === null ? null : (v / (peak = Math.max(peak, v)) - 1) * 100));
    return { ...s, values };
  });
  return { ...chart, series, log: false, caption: '離之前最高點跌了多少 %，圖例數字為最新值' };
}

const rename = (name: string) => NAMES[name] ?? name;

function unifyBlock(block: ReportBlock): ReportBlock {
  if (block.kind === 'stats') return { ...block, items: block.items.map((item) => ({ ...item, label: rename(item.label) })) };
  return block.kind === 'table' ? { ...block, table: unifyTable(block.table) } : block;
}

function unifyTable(table: ReportTable): ReportTable {
  if (!table.head.length) return table; // 沒有標題列的說明表，照原樣
  const isTrades = table.head.includes('出場日');
  const head = table.head.map((name) => (isTrades && TRADE_NAMES[name]) || rename(name));
  // 買賣紀錄的欄位順序也要一樣
  const columns = TRADE_COLUMNS.every((name) => head.includes(name)) ? TRADE_COLUMNS.map((name) => head.indexOf(name)) : head.map((_, i) => i);
  const rows = table.rows.map((row) => ({ ...row, cells: columns.map((i) => unifyCell(row.cells[i], head[i])) }));
  return { ...table, head: columns.map((i) => head[i]), numeric: columns.map((i) => table.numeric[i]), rows };
}

/** 「3529 力旺」只留代號，名稱由畫面補；天數補上單位；股價 50 元以上寫一位小數，以下寫兩位 */
function unifyCell(cell: ReportTable['rows'][number]['cells'][number], head: string) {
  const text = cellText(cell);
  const [, code] = /^(\d{4,6}[A-Z]?)\s/.exec(text) ?? [];
  const [, days] = head === '持有天數' ? (/^(\d+)$/.exec(text) ?? []) : [];
  const price = PRICE_COLUMNS.includes(head) && /^[\d.]+$/.test(text) ? Number(text) : null;
  const next = head === '股票' && code ? code : days ? `${days}天` : price ? price.toFixed(price < 50 ? 2 : 1) : null;
  return next === null || !cell ? cell : { ...cell, runs: [{ text: next, tone: cell.runs[0].tone, bold: false }] };
}
