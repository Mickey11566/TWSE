export interface QuarterlyEps {
  year: number;
  quarter: number;
  value: number;
}

export interface InstitutionalFlow {
  foreignNetShares: number;
  trustNetShares: number;
  dealerNetShares: number;
  totalNetShares: number;
}

export interface DailyInstitutionalData {
  date: string;
  isPreliminary: boolean; // 初版還沒含鉅額交易，證交所約 19:30 更新
  byCode: Map<string, InstitutionalFlow>;
}

export interface TwseEpsRow {
  年度?: string;
  季別?: string;
  公司代號?: string;
  '基本每股盈餘(元)'?: string;
}

export interface TwseInstitutionalResponse {
  stat?: string;
  fields?: string[];
  data?: string[][];
  notes?: string[]; // 報表下方的說明，會寫含不含鉅額交易
}
