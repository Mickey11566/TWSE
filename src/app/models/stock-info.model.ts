export interface StockInfo {
  code: string;
  name: string;
  market: string;
}

/** 每檔最新一天的法人資料 */
export interface InstLatest extends StockInfo {
  date: string; // YYYY-MM-DD；停牌的股票會停在舊日期
  change_20?: number | null; // 近 20 日法人持股比率的增減（百分點）；算不準的是 null
}
