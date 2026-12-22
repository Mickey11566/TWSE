import { BlockRecord, BlockSignals } from './block-warrant.service';
import { cellText, Report } from './report-parser';
import { SignalRating } from './technical-analysis.service';

/** 單一來源對一檔股票的看法；none＝該來源沒有這檔的資料 */
export type Stance = 'bull' | 'bear' | 'neutral' | 'none';
export type Verdict3 = 'conflict' | 'agree' | 'single' | 'weak';

export interface AiSignal {
  code: string;
  score: string;
  status: 'pick' | 'candidate' | 'watch';
  rank: number | null;
}

/** 台股雷達結果；rating 為 null 代表抓不到真實股價 */
export interface RadarSignal {
  rating: SignalRating | null;
  rsi6?: number;
  rsi12?: number;
  osc?: number;
  date?: string;
}

export interface CompareRow {
  code: string;
  ai: AiSignal | null;
  block: BlockRecord | null;
  /** 判定和主窗相同的偵查窗數 */
  blockWindows: number;
  radar: RadarSignal | null;
  stances: { ai: Stance; block: Stance; radar: Stance };
  verdict: Verdict3;
  /** 幾個來源偏多（最多 3） */
  bulls: number;
}

const LIGHT_STATUS: Record<string, AiSignal['status']> = {
  '🟢': 'pick',
  '🟡': 'candidate',
  '⚪': 'watch',
};

/** 從策略報表的執行單取出每檔的狀態；找不到表格時回傳空陣列 */
export function extractAiSignals(report: Report): AiSignal[] {
  for (const section of report.sections) {
    for (const block of section.blocks) {
      if (block.kind !== 'table') continue;
      const { head, rows } = block.table;
      const code = head.indexOf('股票代號');
      const score = head.indexOf('AI 評分');
      const state = head.indexOf('操作狀態');
      if (code < 0 || score < 0 || state < 0) continue;
      return rows.flatMap(({ cells }) => {
        const text = cellText(cells[state]);
        const light = Object.keys(LIGHT_STATUS).find((l) => text.startsWith(l));
        if (!light) return [];
        const rank = /#(\d+)/.exec(text)?.[1];
        return [
          {
            code: cellText(cells[code]),
            score: cellText(cells[score]),
            status: LIGHT_STATUS[light],
            rank: rank ? Number(rank) : null,
          },
        ];
      });
    }
  }
  return [];
}

/** 要對照的股票：AI 入選與候補，加上鉅額權證主窗偏多的 */
export function compareCodes(ai: AiSignal[], block: BlockSignals): string[] {
  const picked = ai.filter((s) => s.status !== 'watch').map((s) => s.code);
  const bullish = primaryRecords(block)
    .filter((r) => blockStance(r) === 'bull')
    .map((r) => r.code);
  return Array.from(new Set([...picked, ...bullish]));
}

export function compareRow(
  code: string,
  ai: AiSignal[],
  block: BlockSignals,
  radar: RadarSignal | null,
): CompareRow {
  const aiSignal = ai.find((s) => s.code === code) ?? null;
  const record = primaryRecords(block).find((r) => r.code === code) ?? null;
  const stances = {
    ai: aiStance(aiSignal),
    block: blockStance(record),
    radar: radarStance(radar),
  };
  return {
    code,
    ai: aiSignal,
    block: record,
    blockWindows: record
      ? block.params.windows.filter((w) =>
          block.windows[w]?.block_directions.some((r) => r.code === code && r.verdict === record.verdict),
        ).length
      : 0,
    radar,
    stances,
    verdict: judge(Object.values(stances)),
    bulls: Object.values(stances).filter((s) => s === 'bull').length,
  };
}

/** 有多有空＝衝突；兩方以上偏多＝一致；只有一方偏多＝單一訊號 */
export function judge(stances: Stance[]): Verdict3 {
  const bulls = stances.filter((s) => s === 'bull').length;
  const bears = stances.filter((s) => s === 'bear').length;
  if (bulls && bears) return 'conflict';
  if (bulls >= 2) return 'agree';
  return bulls === 1 ? 'single' : 'weak';
}

function primaryRecords(block: BlockSignals): BlockRecord[] {
  return block.windows[block.primary_window]?.block_directions ?? [];
}

function aiStance(signal: AiSignal | null): Stance {
  if (!signal) return 'none';
  return signal.status === 'pick' ? 'bull' : 'neutral';
}

function blockStance(record: BlockRecord | null): Stance {
  switch (record?.verdict) {
    case undefined:
      return 'none';
    case 'same_dir_buy':
    case 'lean_buy':
      return 'bull';
    case 'hedge_suspect':
    case 'sell_avoid':
      return 'bear';
    default:
      return 'neutral';
  }
}

function radarStance(radar: RadarSignal | null): Stance {
  if (!radar?.rating) return 'none';
  if (radar.rating === 'DOUBLE_GOLD') return 'bull';
  return radar.rating === 'DEATH_CROSS' ? 'bear' : 'neutral';
}
