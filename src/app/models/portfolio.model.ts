import type { TradeSide } from './backtest.model';

/** 對照用的進場策略；出場規則、成交量門檻、資金規則全部相同，只差在進場條件 */
export type StrategyKey = 'triple' | 'ma-cross' | 'breakout' | 'kd' | 'rsi';

/** 一種策略、一個方向的回測成績 */
export interface StrategyResult {
  monthly: number[]; // 月報酬 %，順序和 months 相同；取多次模擬中年化居中的那一次
  maxDrawdownPercent?: number; // 多次模擬的最大回撤中間值；舊的資料檔沒有這欄
  annualRange: [number, number]; // 多次模擬的年化報酬 %，去掉頭尾各 10%
  trades: number; // 已進場筆數（沒有檔數上限）
  averagePercent: number; // 平均每筆報酬 %（扣成本）
}

/** 策略對照資料（scripts/strategy-compare.mjs 產生） */
export interface StrategyCompareData {
  slots: number; // 最多同時持有幾檔
  runs: number; // 模擬幾次；每次隨機漏掉一些訊號，避免只看到運氣好的那一次
  skipPercent: number; // 每次隨機漏掉幾 % 的訊號
  months: string[]; // YYYY-MM，只含完整月份
  strategies: { key: StrategyKey; results: Record<TradeSide, StrategyResult> }[];
  market: number[]; // 0050 買進持有（含息）的月報酬 %
}

export interface MonthlyStats {
  totalPercent: number; // 累積報酬
  annualPercent: number; // 年化報酬
  maxDrawdownPercent: number; // 最大回撤（用月底淨值算，負數）
}

export interface CompareStrategyRow extends MonthlyStats {
  name: string;
  hint: string;
  averagePercent: number | null; // null = 沒有這個數字
  annualRange: [number, number] | null;
  isMine: boolean; // 台股雷達自己的策略
}
