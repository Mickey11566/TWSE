export type Verdict = 'same_dir_buy' | 'lean_buy' | 'hedge_suspect' | 'sell_avoid' | 'unclear';

/** 欄位說明見 tw-block-warrant 的 SCHEMA.md；沒資料的數字是 null */
export interface BlockRecord {
  code: string;
  name: string;
  verdict: Verdict;
  score: number | null;
  blk_dir: 'buy' | 'sell' | 'neutral';
  blk_wdir: number | null;
  blk_prem: number | null;
  blk_inst_ratio: number | null;
  blk_n: number;
  blk_value: number;
  blk_last: string;
  streak: number | null;
  vol_mult: number | null;
  buy_days: number | null;
  sell_days: number | null;
  call_net_win: number | null;
  put_call_win: number | null;
  wq: number | null;
  call_spread: number | null;
  call_quote_ratio: number | null;
}

export interface BlockSignals {
  date: string;
  inst_final?: boolean; // 法人買賣超是不是最終版；false＝還沒含鉅額交易。舊資料沒有這一欄
  primary_window: string;
  params: { streak_min: number; vol_mult: number; prem_th: number; inst_ratio: number; windows: string[] };
  windows: Record<string, { block_directions: BlockRecord[] }>;
}

export type VerdictFilter = Verdict | 'SIGNAL' | 'ALL';

export interface ResonanceRow {
  code: string;
  name: string;
  verdicts: (Verdict | null)[];
  buy: number;
  hedge: number;
}
