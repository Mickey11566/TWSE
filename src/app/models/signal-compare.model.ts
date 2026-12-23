import type { BlockRecord } from './block-warrant.model';
import type { SignalRating } from './technical-analysis.model';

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
