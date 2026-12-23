import { cellText } from '../@service/report-parser';
import type { LegendGroup } from '../models/legend.model';
import type { ReportCell, ReportSection } from '../models/report.model';

/** 門檻與 wocker 的 ai_report.py、institutional.py、news_sentiment.py 相同，那邊改了這裡要跟著改 */
const STATUS: LegendGroup = {
  title: '操作狀態',
  note: '綠燈只代表策略排名，不是買進建議；大盤空頭時，策略會減碼或不進場。',
  items: [
    { mark: '🟢 #1', text: '入選：評分最高的前 7 檔，數字是名次，有停利停損計畫' },
    { mark: '🟡', text: '候補：條件都符合，但名次排在入選之後，所以沒有計畫' },
    { mark: '⚪', text: '觀察：評分不到 2 分，或股價低於 60 日均線，不符合條件' },
    { mark: '⛔', text: '剔除：名次夠高，但停牌或資料異常，算不出計畫' },
  ],
};

const SHADE: LegendGroup = {
  title: '文字深淺與顏色',
  items: [
    { mark: '深色字', text: '入選的股票（綠燈）' },
    { mark: '淺色字', style: 'muted', text: '沒入選，只供參考（黃燈、白燈）' },
    { mark: '紅字', style: 'up', text: '上漲、獲利；也用在入選名次、停利價、勝率 50% 以上' },
    { mark: '綠字', style: 'down', text: '下跌、虧損；也用在停損價、勝率不到 50%' },
  ],
};

const CHIP: LegendGroup = {
  title: '籌碼',
  note: '百分比是近 20 個交易日，三大法人估計持股比率的增減。例如 +2.3% 是法人持股占比增加 2.3 個百分點，不是股價漲幅。',
  items: [
    { mark: '🟢 大買', text: '增加超過 2%' },
    { mark: '🟡 小買', text: '增加 0.5%～2%' },
    { mark: '⚪ 中性', text: '增減不到 0.5%' },
    { mark: '🟠 小賣', text: '減少 0.5%～2%' },
    { mark: '🔴 大賣', text: '減少超過 2%' },
    { mark: '⚪ 無資料', text: '不在增加或減少的前 200 名，通常是變動很小' },
  ],
};

const NEWS: LegendGroup = {
  title: '新聞',
  note: '依近 5 天新聞的情緒分數判斷。',
  items: [
    { mark: '🟢 強正面', text: '高於 3 分' },
    { mark: '🟡 正面', text: '1～3 分' },
    { mark: '⚪ 中性', text: '-1～1 分，或沒有相關新聞' },
    { mark: '🟠 負面', text: '-3～-1 分' },
    { mark: '🔴 強負面', text: '低於 -3 分' },
  ],
};

const EXIT: LegendGroup = {
  title: '出場原因',
  items: [
    { mark: '🟢 停利', text: '漲到停利價賣出' },
    { mark: '🔴 停損', text: '跌到停損價賣出' },
    { mark: '⚪ 時間到期', text: '持有到最長天數，兩個價位都沒碰到' },
  ],
};

const REGIME: LegendGroup = {
  title: '大盤狀態（Regime）',
  items: [
    { mark: '🟢 多頭', text: '0050 高於 60 日均線' },
    { mark: '🔴 空頭', text: '0050 低於 60 日均線' },
  ],
};

const STREAK: LegendGroup = {
  title: '近 5 筆走勢',
  note: '由左到右＝由舊到新。',
  items: [
    { mark: '🟢', text: '這筆賺錢' },
    { mark: '🔴', text: '這筆賠錢' },
  ],
};

const HEATMAP: LegendGroup = {
  title: '月報酬底色',
  note: '顏色越深，漲跌幅越大（20% 以上同色）。',
  items: [
    { mark: '紅底', style: 'up', text: '當月賺錢' },
    { mark: '綠底', style: 'down', text: '當月賠錢' },
  ],
};

/** 訊號對照頁的說明 */
export const COMPARE_LEGENDS: LegendGroup[] = [
  {
    title: '文字顏色',
    items: [
      { mark: '紅字', style: 'up', text: '偏多：AI 入選、鉅額權證同向買入或偏買、雷達雙金叉' },
      { mark: '綠字', style: 'down', text: '偏空：避險換倉、出貨避開、雷達雙死叉' },
      { mark: '黑字', text: '中性：AI 候補或觀察、權證不明、只有一項金叉或盤整' },
      { mark: '淺色字', style: 'muted', text: '沒有這個來源的資料，或是補充數字' },
    ],
  },
  {
    title: '數字',
    items: [
      { mark: '一致 2/3', text: '三個來源中有 2 個偏多' },
      { mark: '3/5 窗相同', text: '鉅額權證的 5 種觀察天數中，有 3 種判定相同，越多越可信' },
      { mark: 'RSI 70/60', text: '6 日 RSI／12 日 RSI，前者較大代表短線轉強' },
      { mark: 'MACD 柱', text: '大於 0 代表動能偏多，小於 0 偏空' },
    ],
  },
];

/** 依段落裡實際出現的欄位，挑出需要的說明 */
export function legendsOf(section: ReportSection): LegendGroup[] {
  const heads = new Set<string>();
  const stats = new Set<string>();
  let heatmap = false;
  for (const block of section.blocks) {
    if (block.kind === 'table') block.table.head.forEach((h) => heads.add(h));
    if (block.kind === 'stats') block.items.forEach((s) => stats.add(s.label));
    if (block.kind === 'heatmap') heatmap = true;
  }
  return [
    ...(heads.has('操作狀態') ? [STATUS, SHADE] : []),
    ...(heads.has('籌碼') ? [CHIP] : []),
    ...(heads.has('新聞') ? [NEWS] : []),
    ...(heads.has('出場原因') || (heads.has('原因') && heads.has('出場日')) ? [EXIT] : []),
    ...(stats.has('大盤 Regime') ? [REGIME] : []),
    ...(stats.has('近 5 筆走勢') ? [STREAK] : []),
    ...(heatmap ? [HEATMAP] : []),
  ];
}

const LIGHT_LABELS: Record<string, Record<string, string>> = {
  操作狀態: { '🟢': '入選', '🟡': '候補', '⚪': '觀察', '⛔': '剔除' },
  原因: { '🟢': '停利', '🔴': '停損', '⚪': '時間到期', '🟡': '移動停利' },
};

/** 這些欄位的字很短，斷行會很難讀 */
export function isShortColumn(head: string): boolean {
  return ['操作狀態', '區間執行計畫', '籌碼', '新聞', '原因', '出場原因'].includes(head);
}

/** 報表只給燈號、沒有文字時，補上中文 */
export function lightLabel(head: string, cell: ReportCell): string {
  const labels = LIGHT_LABELS[head];
  const text = cellText(cell);
  if (!labels || /\p{Script=Han}/u.test(text)) return '';
  return labels[Array.from(text)[0]] ?? '';
}

/** 模擬交易「今日訊號」的小標只有燈號，補上中文 */
export function headingLabel(section: ReportSection, text: string): string {
  if (!section.title.includes('今日訊號')) return text;
  if (text === '🟢') return '🟢 次一交易日計畫';
  if (text === '🔴') return '🔴 近 7 日出場';
  return text;
}
