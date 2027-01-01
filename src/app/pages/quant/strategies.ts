import { LONG_TERM_MARKET } from '../../shared/score-card.component';
import type { StrategyKey } from '../../models/quant.model';
import type { Score } from '../../models/score.model';

/** 2019 年起的模擬，成交量隨機差 ±5%（像含不含零股），股價和規則都不變，24 次的最低～最高和中間值 */
export const SWING: Record<StrategyKey, string> = {
  'surge-pro': '37%～55%（中間 47%）',
  surge: '38%～45%（中間 41%）',
  guard: '30%～45%（中間 38%）',
};

/** SURGE PRO 放到 2008～2026 年、每年重挑股票的成績，2026/12/26 算的固定數字；三個策略的完整數字在 docs/資料來源與陷阱.md */
export const SURGE_PRO_LONG_TERM: Score = { annual: '+2.3%', drawdown: '-70%', ...LONG_TERM_MARKET };

/** 總覽頁上面的提醒：成績為什麼偏高；下面的卡片和「選哪個策略」是策略作者寫的 */
export const OVERVIEW_NOTE =
  '下面的成績偏高：可以買的股票是 2026 年才挑的，等於事先知道哪些會漲，也沒有算滑價。策略名稱旁邊的說法和下面「選哪個策略」那張表，是策略作者依 2019 年以後的模擬寫的，沒有驗證過，不代表哪一個真的比較穩。「弱勢去風險」是指不買新的，不是把手上的賣光。';

/** 0050 以前每年的報酬 %（含息），固定不變；2019 從 4/11 算，和報表的起點一樣。2022 年起讀操作單的資料 */
export const PAST_MARKET_YEARS: Record<string, number> = { 2019: 20.5, 2020: 31.1, 2021: 21.9 };
