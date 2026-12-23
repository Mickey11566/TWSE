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
  state: 'loading' | 'ok' | 'error';
}

export interface Column {
  label: string;
  key: keyof RankRow;
  type: 'lots' | 'percent' | 'count';
}
