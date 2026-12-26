/**
 * 股數有變的那天：[之前最後的收盤價, 當天收盤價, 官方參考價, 只扣股利的參考價, 每股配現金多少元, 減資的換股]
 * 後三個不一定有：第四個有現金增資才有；第五個上櫃的都有，上市的從 2025/09 起才有，沒有的看 Yahoo 扣了多少；
 * 第六個減資才有：[原本 1 股換成幾股, 每股退還多少元]。退還現金的不能用參考價算股數（中環 2026/10/12 是 0.9 股，參考價會算成 1.011）
 */
export type ShareChange = [previous: number, close: number, reference: number, afterDividend?: number | null, cash?: number | null, exchange?: [shares: number, refund: number]];

/** 一檔股票的重要日子，畫面提醒用；日期都是 YYYY/MM/DD */
export interface ActionDates {
  shareChanges: string[]; // 股數有變的日子，由舊到新
  next: string | null; // 官方數字還沒收錄的除權息；通常是以後的，除權息當天晚上更新前就是今天
}

/** 官方公布的除權息、減資、變更面額（public/data/actions.json）；都是「日期 → 代號 → 內容」，日期是 YYYY/MM/DD */
export interface CorporateActions {
  /** 各市場已經收錄到哪一天 */
  through: { TWSE: string; TPEX: string };
  /** 只配現金：參考價是前一天收盤價的幾倍 */
  cash: Record<string, Record<string, number>>;
  /** 配股、現金增資；同一天可能也配現金 */
  rights: Record<string, Record<string, ShareChange>>;
  /** 減資、變更面額；之前會停止交易幾天 */
  resized: Record<string, Record<string, ShareChange>>;
  /** 那天的行情標成除權息，官方結果表卻還沒列出來的：日期 → 代號 */
  pending?: Record<string, string[]>;
  /** 還沒收錄的除權息：日期 → 代號 */
  upcoming: Record<string, string[]>;
}
