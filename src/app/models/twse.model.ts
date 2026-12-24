export interface TwseDailyQuote {
  code: string;
  name: string;
  tradeVolume: number;
  open: number;
  high: number;
  low: number;
  close: number;
  change: number;
  previousClose: number;
}

export interface TwseApiRow {
  Code?: string;
  Name?: string;
  TradeVolume?: string;
  OpeningPrice?: string;
  HighestPrice?: string;
  LowestPrice?: string;
  ClosingPrice?: string;
  Change?: string;
}

export interface MarketOverviewData {
  index: number;
  change: number;
  changePercent: number;
  turnover: number;
  date: string; // YYYY/MM/DD；證交所傍晚才換成當天的
}

/** 上市公司基本資料（只取用到的欄位） */
export interface CompanyProfileRow {
  公司代號?: string;
  產業別?: string;
}

export interface FmtqikRow {
  Date?: string;
  TradeVolume?: string;
  TradeValue?: string;
  Transaction?: string;
  TAIEX?: string;
  Change?: string;
}
