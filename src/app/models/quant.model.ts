import type { Report } from './report.model';
import type { Score } from './score.model';

export type StrategyKey = 'surge-pro' | 'surge' | 'guard';

/** 某個策略的報表成績：從 from 那個月起模擬 */
export interface StrategyScore {
  strategy: StrategyKey;
  from: string; // YYYY/MM
  simulated: Score;
  winRate: string; // 勝率，例如 54.3%
  trades: string; // 已出場幾筆
  averagePercent: string; // 平均每筆報酬
  holdings: number | null; // 模擬現在抱著幾檔；報表沒寫是 null
}

/** 總覽頁的卡片 */
export interface StrategyCard {
  key: string;
  tag: string;
  desc: string;
  score: StrategyScore | null; // 讀不到報表時是 null
  date: string; // 這張卡片用的報表日期
}

export interface ViewState {
  status: 'loading' | 'ok' | 'error';
  key: string;
  report?: Report;
  score?: StrategyScore | null; // 策略頁最上面的成績；總覽、對照頁沒有
  cards: StrategyCard[];
  date?: string; // 報表日期，載入中沒有
}
