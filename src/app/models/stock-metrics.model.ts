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
}
