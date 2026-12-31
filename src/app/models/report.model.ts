/** 漲或好＝up（紅），跌或壞＝down（綠） */
export type Tone = 'up' | 'down' | '';

/** 一小段文字 */
export interface TextRun {
  text: string;
  tone: Tone;
  bold: boolean;
  href?: string;
  /** 股票代號；畫面會補上名稱和連結 */
  code?: string;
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
  /** 怎麼排的，例如「出場日新的在上面」；沒有特別意義的不寫 */
  order?: string;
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
  /** 圖下面的說明；沒給就寫「起點 = 100」 */
  caption?: string;
}

/** 月報酬：一列一年，12 個月 */
export interface HeatmapRow {
  year: string;
  months: (number | null)[];
  /** 全年報酬 %；沒給就把每個月接起來算 */
  total?: number;
  /** 同期 0050 的全年報酬 % */
  market?: number;
}

export type ReportBlock =
  | { kind: 'text'; runs: TextRun[]; /** 重點，用框框放在段落最上面；一個段落最多一個 */ isKey?: boolean }
  | { kind: 'heading'; text: string }
  | { kind: 'stats'; items: ReportStat[] }
  | { kind: 'table'; table: ReportTable }
  | { kind: 'heatmap'; rows: HeatmapRow[] }
  | { kind: 'image'; src: string; alt: string }
  | { kind: 'chart'; chart: ReportChart }
  | { kind: 'ranking' };

export interface ReportSection {
  title: string;
  /** 標題旁邊的小字 */
  note?: string;
  blocks: ReportBlock[];
}

export interface ReportCard {
  href: string;
  tag: string;
  desc: string;
}

/** 不買的原因：回撤太深、回撤縮小了但還沒數完、連續停損、持股滿了、錢不夠、大盤弱、VIX 太高、沒有合格的 */
export type NoEntryReason = 'drawdown' | 'cooldown' | 'losses' | 'full' | 'cash' | 'market' | 'vix' | 'none';

/** 下個交易日模擬預計買什麼；由報表用同一個回測引擎多算一天 */
export interface NextEntry {
  /** 2027-01-04 */
  date: string;
  /** 預計買進的股票代號，照排名；空的就是不買 */
  codes: string[];
  reason: NoEntryReason | '';
  /** 暫停中，最快哪一天才開放買 */
  nextOpen: string | null;
  /** 回撤只超過一點點，明天漲回來就可能會買 */
  mayRecover?: boolean;
}

export interface Report {
  title: string;
  intro: TextRun[];
  cards: ReportCard[];
  sections: ReportSection[];
  footer: TextRun[];
  /** 舊報表沒有 */
  nextEntry?: NextEntry;
}
