import type { InstitutionalFlow, QuarterlyEps } from './stock-metrics.model';

export type ActiveTab = 'WATCHLIST' | 'SCANNER';

export type FilterType = 'DOUBLE_GOLD' | 'RSI_GOLD' | 'MACD_GOLD' | 'TRIPLE' | 'ALL';

export type PriceDirection = 'UP' | 'DOWN' | 'FLAT';

export type TradeStatusFilter = 'ALL' | 'HOLDING' | 'TAKE_PROFIT' | 'STOP_LOSS';

export interface MarketOverview {
  index: number;
  change: number;
  changePercent: number;
  turnover: number;
  risingCount: number;
  fallingCount: number;
  foreignNetBuy: number;
}

export type SignalState = 'POSITIVE' | 'NEGATIVE' | 'UNKNOWN';

export interface PotentialSignal {
  label: string;
  state: SignalState;
}

export interface SelectedStockMetrics {
  latestEps: QuarterlyEps | null;
  epsYearOverYear: number | null;
  forwardPe: number | null;
  institutionalDate: string | null;
  institutionalFlow: InstitutionalFlow | null;
  potentialScore: number;
  evaluatedSignalCount: number;
  potentialLabel: string;
  signals: PotentialSignal[];
}
