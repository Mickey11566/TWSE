import { LONG_TERM_MARKET } from '../../shared/score-card.component';
import type { StrategyKey } from '../../models/quant.model';
import type { Score } from '../../models/score.model';

/**
 * 三個策略的長期成績：2026/12/26 用各自的規則試算 2008～2026 年，固定數字，不會每天更新，算法寫在 docs/資料來源與陷阱.md
 * expected 是每年重挑當時成交額大的股票；currentList 是用它們現在的名單（2026 年才挑的）
 * range 是 20 次隨機漏掉 15% 訊號的最低～最高；second 是 2026/12/27 用另一套獨立寫的程式、只算上市股票重算的
 * swing：2019 年起的模擬，成交量隨機差 ±5%（像含不含零股），股價和規則都不變，24 次的最低～最高和中間值
 */
export const LONG_TERM: Record<StrategyKey, { expected: Score; currentList: string; range: string; second: string; swing: string }> = {
  'surge-pro': { expected: { annual: '+2.3%', drawdown: '-70%', ...LONG_TERM_MARKET }, currentList: '+9.5%、-42%', range: '-3.6%～+5.7%', second: '+4.4%', swing: '37%～55%（中間 47%）' },
  surge: { expected: { annual: '+1.1%', drawdown: '-68%', ...LONG_TERM_MARKET }, currentList: '+9.3%、-44%', range: '-0.5%～+7.1%', second: '+4.7%', swing: '38%～45%（中間 41%）' },
  guard: { expected: { annual: '+0.4%', drawdown: '-76%', ...LONG_TERM_MARKET }, currentList: '+6.0%、-60%', range: '-2.4%～+2.8%', second: '+3.0%', swing: '30%～45%（中間 38%）' },
};

/** 總覽頁上面的提醒：下面的卡片和「選哪個策略」是策略作者寫的 */
export const OVERVIEW_NOTE =
  '策略名稱旁邊的說法和下面「選哪個策略」那張表，是策略作者依 2019 年以後的模擬寫的，沒有驗證過。放到 2008～2026 年，三個策略的年化都輸給 0050，最大回撤 -68%～-76%，沒有哪一個比較穩。「弱勢去風險」是指不買新的，不是把手上的賣光。';

/** 0050 以前每年的報酬 %（含息），固定不變；2019 從 4/11 算，和報表的起點一樣。2022 年起讀操作單的資料 */
export const PAST_MARKET_YEARS: Record<string, number> = { 2019: 20.5, 2020: 31.1, 2021: 21.9 };
