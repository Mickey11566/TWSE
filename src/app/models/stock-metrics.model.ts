/** 今年累計到某一季的 EPS；證交所的開放資料給的是累計，不是單季 */
export interface CumulativeEps {
  year: number;
  quarter: number; // 累計到第幾季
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
  title?: string; // 115年12月24日 三大法人買賣超日報
  fields?: string[];
  data?: string[][];
  notes?: string[]; // 報表下方的說明，會寫含不含鉅額交易
}
