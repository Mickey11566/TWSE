export type Category = 'foreign' | 'trust' | 'dealer' | 'main_force' | 'three_inst_net';

export type Direction = 'up' | 'down';

export interface RankRow {
  code: string;
  name: string;
  market: string;
  net_lots: number;
  date?: string;
  ratio?: number;
  pct_cap?: number;
  n_brokers?: number;
  days?: number; // 主力才有：這段期間有幾天抓到資料
  foreign_lots?: number;
  trust_lots?: number;
  dealer_lots?: number;
}

export interface MainForceFile {
  date: string;
  windows: Record<string, RankRow[]>;
  window_meta?: Record<string, { missing?: string[] }>;
}

export interface RankResult {
  rows: RankRow[];
  date: string;
  missing: string[];
  hidden: number; // 主力才有：缺幾天資料、沒有列出來的股票數
  state: 'loading' | 'ok' | 'error';
  meta: InstMeta | null; // 一起讀到的版本；不知道是 null
}

/** 法人資料是哪一版，每次更新都會重寫；傍晚的初版還沒含鉅額交易，外資持股也還沒公布 */
export interface InstMeta {
  date: string; // YYYY-MM-DD
  final: boolean; // 買賣超和外資持股都到齊
  flows_final?: boolean; // 買賣超已含鉅額交易
}

/** 某一天每檔的籌碼變化 */
export interface ChipData {
  date: string;
  note: string; // 資料還沒到齊時的說明；到齊了是空的
  changes: Map<string, number>; // 代號 → 近 20 日法人持股比率的增減（百分點）
}

export interface Column {
  label: string;
  key: keyof RankRow;
  type: 'lots' | 'percent' | 'count';
}
