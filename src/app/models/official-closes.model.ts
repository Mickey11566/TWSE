/**
 * 官方收盤價（public/data/closes/0.json～9.json，檔名是股票代號的最後一碼），上市和上櫃的個股都有
 * 只留最近 15 個月，部署時由 scripts/closes.mjs 補上新的交易日
 */
export interface OfficialCloses {
  /** 交易日 YYYY/MM/DD，由舊到新 */
  days: string[];
  /** 代號 → 每個交易日的收盤價，順序和 days 相同；那天沒有成交、還沒上市是 null */
  closes: Record<string, (number | null)[]>;
  /** 最近幾天（舊的檔案沒有）；recent 是代號 → 每天的 [開, 高, 低]，順序和 recentDays 相同，沒有成交是 null */
  recentDays?: string[];
  recent?: Record<string, ([open: number, high: number, low: number] | null)[]>;
  /** 這段期間才上市櫃的：代號 → 第一天；之前是興櫃的價格 */
  listed?: Record<string, string>;
}
