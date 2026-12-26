import { LONG_TERM_MARKET } from '../../shared/score-card.component';
import type { StrategyKey } from '../../models/quant.model';
import type { Score } from '../../models/score.model';

/**
 * 三個策略的長期成績：2026/12/26 用各自的規則試算 2008～2026 年，固定數字，不會每天更新，算法寫在 README
 * expected 是每年重挑當時成交額大的股票；currentList 是用它們現在的名單（2026 年才挑的）
 */
export const LONG_TERM: Record<StrategyKey, { expected: Score; currentList: string }> = {
  'surge-pro': { expected: { annual: '+2.3%', drawdown: '-70%', ...LONG_TERM_MARKET }, currentList: '+9.5%、-42%' },
  surge: { expected: { annual: '+1.1%', drawdown: '-68%', ...LONG_TERM_MARKET }, currentList: '+9.3%、-44%' },
  guard: { expected: { annual: '+0.4%', drawdown: '-76%', ...LONG_TERM_MARKET }, currentList: '+6.0%、-60%' },
};

/** 0050 以前每年的報酬 %（含息），固定不變；2019 是 5～12 月，和報表的起點一樣。2022 年起讀操作單的資料 */
export const PAST_MARKET_YEARS: Record<string, number> = { 2019: 18.1, 2020: 31.1, 2021: 21.9 };
