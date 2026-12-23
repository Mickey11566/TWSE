import type { Report, ReportStat } from './report.model';

export interface StrategyCard {
  key: string;
  tag: string;
  desc: string;
  stats: ReportStat[];
  date: string; // 這張卡片用的報表日期
}

export interface ViewState {
  status: 'loading' | 'ok' | 'error';
  key: string;
  report?: Report;
  cards: StrategyCard[];
  date?: string; // 報表日期，載入中沒有
}
