/**
 * 把每日同步進來的報表 HTML（深色風格）拆成資料，
 * 讓畫面用 TWSE 自己的樣式重畫。報表每天被覆蓋也不受影響。
 */
export type Tone = 'up' | 'down' | '';

/** 一小段文字 */
export interface TextRun {
  text: string;
  tone: Tone;
  bold: boolean;
  href?: string;
  /** 這段文字前要換行 */
  br?: boolean;
}

export interface ReportCell {
  runs: TextRun[];
  /** 長條圖寬度（0～100），只有分布圖的欄位才有 */
  bar?: number;
  tone: Tone;
}

export interface ReportTable {
  head: string[];
  rows: { cells: ReportCell[]; muted: boolean }[];
  /** 每一欄是否為數字（靠右對齊） */
  numeric: boolean[];
}

export interface ReportStat {
  label: string;
  value: string;
  tone: Tone;
}

export interface ChartSeries {
  name: string;
  values: (number | null)[];
  dashed: boolean;
}

export interface ReportChart {
  labels: string[];
  series: ChartSeries[];
  log: boolean;
}

/** 月報酬：一列一年，12 個月 */
export interface HeatmapRow {
  year: string;
  months: (number | null)[];
}

export type ReportBlock =
  | { kind: 'text'; runs: TextRun[] }
  | { kind: 'heading'; text: string }
  | { kind: 'stats'; items: ReportStat[] }
  | { kind: 'table'; table: ReportTable }
  | { kind: 'heatmap'; rows: HeatmapRow[] }
  | { kind: 'image'; src: string; alt: string }
  | { kind: 'chart'; chart: ReportChart }
  | { kind: 'ranking' };

export interface ReportSection {
  title: string;
  blocks: ReportBlock[];
}

export interface ReportCard {
  href: string;
  tag: string;
  desc: string;
}

export interface Report {
  title: string;
  intro: TextRun[];
  cards: ReportCard[];
  sections: ReportSection[];
  footer: TextRun[];
}

/** 來源報表：綠＝好、紅＝壞。台股習慣相反，所以好→up（紅）、壞→down（綠） */
const GOOD_COLOR = /#(00ff00|4ade80|34d399|26de81)\b/i;
const BAD_COLOR = /#(ff4444|f87171|ff6b6b)\b/i;
/** 燈號有意義，要保留；其餘 emoji 只是裝飾 */
const LIGHTS = '🟢🔴🟡⚪🚫';

export function parseReport(html: string): Report {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const root = doc.querySelector('.container, .wrap');
  if (!root) throw new Error('報表格式不符，找不到內容');

  const report: Report = { title: '', intro: [], cards: [], sections: [], footer: [] };
  let current: ReportSection | null = null;

  const open = (title: string): ReportSection => {
    const section: ReportSection = { title, blocks: [] };
    report.sections.push(section);
    return section;
  };
  const add = (block: ReportBlock, fallbackTitle: string) => {
    current ??= open(fallbackTitle);
    current.blocks.push(block);
  };

  const walk = (parent: Element): void => {
    for (const el of Array.from(parent.children)) {
      const tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'BUTTON') continue;
      // 策略總覽的結論寫死舊回測數字，會和當日報表互相矛盾，不顯示
      if (el.matches('.verdict')) continue;

      if (tag === 'H1') {
        report.title = cleanText(el.textContent);
      } else if (tag === 'H2') {
        current = open(cleanText(el.textContent));
      } else if (el.id === 'lchipWidget') {
        // 法人排行原本靠報表內的程式抓資料，改由 InstitutionalRankComponent 處理
        current = open(cleanText(el.querySelector('h2')?.textContent));
        current.blocks.push({ kind: 'ranking' });
      } else if (el.matches('.disclaimer, footer')) {
        report.footer = toRuns(el);
      } else if (el.matches('a.card')) {
        report.cards.push({
          href: el.getAttribute('href') ?? '',
          tag: cleanText(el.querySelector('.tag')?.textContent),
          desc: cleanText(el.querySelector('.desc')?.textContent),
        });
      } else if (tag === 'H3') {
        add({ kind: 'heading', text: cleanText(el.textContent) }, '');
      } else if (el.matches('.stats')) {
        add({ kind: 'stats', items: parseStats(el) }, '');
      } else if (tag === 'TABLE') {
        const table = parseTable(el);
        const months = parseHeatmap(table);
        add(months ? { kind: 'heatmap', rows: months } : { kind: 'table', table }, '');
      } else if (tag === 'IMG') {
        add(
          { kind: 'image', src: el.getAttribute('src') ?? '', alt: el.getAttribute('alt') ?? '' },
          '',
        );
      } else if (tag === 'CANVAS') {
        const chart = parseChart(html, el.id);
        if (chart) add({ kind: 'chart', chart }, '全期權益曲線');
      } else if (tag === 'P') {
        const runs = toRuns(el);
        if (!runs.length) continue;
        if (current) (current as ReportSection).blocks.push({ kind: 'text', runs });
        else report.intro = runs;
      } else {
        walk(el);
      }
    }
  };
  walk(root);
  return report;
}

/** 去掉裝飾 emoji，並把連續空白縮成一格 */
export function cleanText(text: string | null | undefined): string {
  return stripEmoji(text ?? '').trim();
}

function stripEmoji(text: string): string {
  return text
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, (e) => (LIGHTS.includes(e) ? e : ''))
    .replace(/\s+/g, ' ');
}

function toneOf(el: Element): Tone {
  const style = el.getAttribute('style') ?? '';
  if (GOOD_COLOR.test(style)) return 'up';
  if (BAD_COLOR.test(style)) return 'down';
  return '';
}

function toRuns(root: Element): TextRun[] {
  const runs: TextRun[] = [];
  let br = false;

  const visit = (node: Node, tone: Tone, bold: boolean, href?: string): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = stripEmoji(node.textContent ?? '');
      if (!text.trim() && !runs.length) return;
      if (text) {
        runs.push({ text, tone, bold, href, br });
        br = false;
      }
      return;
    }
    if (!(node instanceof Element) || /^(SCRIPT|STYLE)$/.test(node.tagName)) return;
    if (node.tagName === 'BR') {
      br = runs.length > 0;
      return;
    }
    const link = node.tagName === 'A' ? safeHref(node.getAttribute('href')) : href;
    const nextTone = toneOf(node) || tone;
    const nextBold = bold || node.tagName === 'B' || node.tagName === 'STRONG';
    node.childNodes.forEach((child) => visit(child, nextTone, nextBold, link));
  };
  visit(root, '', false);
  return runs;
}

/** 只留外部連結；報表之間的連結改由畫面上的分頁切換 */
function safeHref(href: string | null): string | undefined {
  return href && /^https:\/\//.test(href) ? href : undefined;
}

function parseStats(el: Element): ReportStat[] {
  return Array.from(el.querySelectorAll('.stat-card')).map((card) => {
    const value = card.querySelector('.value');
    return {
      label: cleanText(card.querySelector('.label')?.textContent),
      value: cleanText(value?.textContent),
      tone: value ? toneOf(value) : '',
    };
  });
}

function parseTable(el: Element): ReportTable {
  const trs = Array.from(el.querySelectorAll('tr'));
  const headRow = trs.find((tr) => tr.querySelector('th'));
  const rows = trs
    .filter((tr) => tr !== headRow)
    .map((tr) => ({
      cells: Array.from(tr.children).map(parseCell),
      muted: /opacity/.test(tr.getAttribute('style') ?? ''),
    }));
  const head = Array.from(headRow?.children ?? []).map((th) => cleanText(th.textContent));
  const numeric = head.map((_, i) => {
    const texts = rows.map((r) => cellText(r.cells[i])).filter((t) => t && t !== '-');
    return i > 0 && texts.length > 0 && texts.every((t) => /^[+\-−]?[\d,.]+(?!.*-\d\d-)/.test(t));
  });
  return { head, rows, numeric };
}

function parseCell(td: Element): ReportCell {
  const runs = toRuns(td);
  const text = runs.map((r) => r.text).join('').trim();
  const bar = td.querySelector('div[style*="width"]');
  if (bar) {
    const style = bar.getAttribute('style') ?? '';
    return { runs: [], bar: parseFloat(/width:\s*([\d.]+)%/.exec(style)?.[1] ?? '0'), tone: toneOf(bar) };
  }
  // 沒標顏色的 +1.2 / -3.4% 依正負號上色
  const sign: Tone = /^\+\d/.test(text) ? 'up' : /^[-−]\d[^~]*$/.test(text) ? 'down' : '';
  return { runs, tone: toneOf(td) || sign };
}

export function cellText(cell: ReportCell | undefined): string {
  return (cell?.runs ?? []).map((r) => r.text).join('').trim();
}

/** 「股票」欄且內容只有代號時回傳代號，其他欄位（例如交易數 1072）回傳 null */
export function stockCodeOf(table: ReportTable, column: number, cell: ReportCell): string | null {
  if (!/^股票(代號)?$/.test(table.head[column] ?? '')) return null;
  const text = cellText(cell);
  return /^\d{4,6}[A-Z]?$/.test(text) ? text : null;
}

/** 「月份 / 月報酬」兩欄長表 → 年 × 月 */
function parseHeatmap(table: ReportTable): HeatmapRow[] | null {
  if (table.head.join() !== '月份,月報酬') return null;
  const years = new Map<string, (number | null)[]>();
  for (const { cells } of table.rows) {
    const [year, month] = cellText(cells[0]).split('-');
    if (!years.has(year)) years.set(year, Array(12).fill(null));
    const value = parseFloat(cellText(cells[1]));
    years.get(year)![Number(month) - 1] = Number.isFinite(value) ? value : null;
  }
  return Array.from(years, ([year, months]) => ({ year, months }));
}

/** 從報表內的 Chart.js 程式碼取出數列 */
function parseChart(html: string, id: string): ReportChart | null {
  const start = html.indexOf(`getElementById('${id}').getContext`);
  if (start < 0) return null;
  // 只取這張圖的設定，後面可能緊接下一張圖的資料
  const end = html.indexOf('\n});', start);
  const code = html.slice(start, end < 0 ? undefined : end);
  const labels = /labels:(\[[^\]]*\])/.exec(code)?.[1];
  if (!labels) return null;

  // datasets 可能直接寫在裡面，也可能先存成變數
  const variable = /datasets:(\w+)/.exec(code)?.[1];
  const source = variable
    ? (new RegExp(`var ${variable}=(.*)`).exec(html)?.[1] ?? '')
    : code;
  const series = Array.from(
    source.matchAll(/\{label:"([^"]*)",data:(\[[^\]]*\])([^}]*)\}/g),
    ([, name, data, rest]) => ({
      name,
      values: JSON.parse(data.replace(/NaN/g, 'null')) as (number | null)[],
      dashed: rest.includes('borderDash'),
    }),
  );
  return series.length
    ? { labels: JSON.parse(labels), series, log: code.includes("type:'logarithmic'") }
    : null;
}
