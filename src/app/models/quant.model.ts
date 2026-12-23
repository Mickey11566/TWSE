import type { Report, ReportStat } from './report.model';

export interface StrategyCard {
  key: string;
  tag: string;
  desc: string;
  stats: ReportStat[];
}

export interface ViewState {
  status: 'loading' | 'ok' | 'error';
  key: string;
  report?: Report;
  cards: StrategyCard[];
}
