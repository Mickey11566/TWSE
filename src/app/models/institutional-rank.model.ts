export type Category = 'foreign' | 'trust' | 'dealer' | 'three_inst_net' | 'big_holders';

export type Direction = 'up' | 'down';

export interface RankRow {
  code: string;
  name: string;
  market: string;
  net_lots?: number; // 大戶持股沒有
  date?: string;
  ratio?: number;
  pct_cap?: number;
  foreign_lots?: number;
  trust_lots?: number;
  dealer_lots?: number;
  holders?: number; // 大戶持股才有：大戶有幾人
  change?: number; // 大戶持股才有：比例增減幾個百分點；沒有以前的可以比就沒有
}

/** 大戶（持有超過 1,000 張）合計占幾 %，集保每週公布一次 */
export interface BigHoldersFile {
  date: string;
  since: Record<string, string>; // 幾週前 → 拿哪一天的來比；還沒累積到就沒有
  rows: (RankRow & Record<`change_${number}`, number | undefined>)[];
}

export interface RankResult {
  rows: RankRow[];
  date: string;
  since?: string; // 大戶持股才有：和哪一天比；空的是還沒有以前的資料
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
  type: 'lots' | 'percent' | 'points' | 'count';
}
