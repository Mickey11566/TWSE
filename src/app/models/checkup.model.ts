import type { ChipHistory, HoldingState, PlanChip, PlanData, PlanExitReason, PlanHolding, PlanWarning, RevenueHistory } from './plan.model';

/** 使用者輸入的一檔持股；只存在這台裝置的瀏覽器 */
export interface CheckupInput {
  code: string;
  name: string;
  market: string; // TWSE 上市、TPEX 上櫃
  price: number; // 均價，和券商 App 庫存頁一樣
  shares: number; // 庫存股數
  date: string | null; // 第一次買進的日期 YYYY/MM/DD；沒填是 null
  basis?: { kind: ShareBasis; date: string }; // 使用者說均價和股數是那天配股、減資、分割之前還是之後的；沒說過就自動判斷
}

/** BEFORE 還是原本的數字（新股入帳前，券商不會換算）、AFTER 券商已經換算過 */
export type ShareBasis = 'BEFORE' | 'AFTER';

/** 買進後配股、減資、分割過：均價和股數怎麼換算 */
export interface CheckupShareChange {
  date: string; // 最近一次是哪天
  count: number; // 買進時的 1 股是現在的幾股
  basis: ShareBasis; // 這次把輸入的數字當作哪一種
  refund: number; // 減資時，原本每股退還多少元；沒有退還是 0
  price: number; // 現在的均價
  shares: number; // 現在的股數
}

/** 沒填日期時，如果是更早買的，結論會更糟 */
export interface CheckupWorseDate {
  date: string;
  verdict: CheckupVerdict;
}

/** 檢查一檔要用的資料；讀不到或沒有這檔的是 null，那一項就先不判斷 */
export interface CheckupData {
  plan: PlanData | null; // 用裡面的大盤資料
  chips: ChipHistory | null;
  revenue: RevenueHistory | null;
}

/** 結論：HOLD 續抱、WAIT 跌破出場價在等收紅、SELL 下個交易日開盤賣、OVERDUE 早就該賣但還沒賣 */
export type CheckupVerdict = 'HOLD' | 'WAIT' | 'SELL' | 'OVERDUE';

/** 某一天收盤後的結論；價格是那天實際看到的 */
export interface CheckupDay {
  date: string;
  close: number;
  stopPrice: number;
  verdict: CheckupVerdict;
}

/** 從買進那天一天一天走到最新一天的結果；日期都是第幾根 K 棒 */
export interface CheckupWalk {
  h: HoldingState;
  days: CheckupDay[];
  breach: { day: number; stop: number }; // 最近一次跌到出場價是哪天、那天的出場價
  signal: number | null; // 哪一天收盤後決定要賣
  isMarketSignal: boolean; // 是因為大盤弱才賣的
  missed: { day: number; isLate: boolean } | null; // 之前的賣出訊號，後來不算了
}

/** 在某個價格賣掉，扣掉手續費和證交稅後賺多少 */
export interface CheckupProfit {
  amount: number; // 元
  percent: number;
}

/** 健檢結果；價格都是現在看到的股價 */
export interface CheckupResult {
  dataDate: string; // 用到哪一天的收盤價
  entryDate: string; // 從哪一天開始算
  isDateGuessed: boolean; // 沒填買進日，用股價推算的
  verdict: CheckupVerdict;
  exitReason: PlanExitReason | null; // 為什麼要賣（等收紅中也會有）；續抱是 null
  signalDate: string | null; // 哪天收盤後決定要賣；還沒決定是 null
  missedDate: string | null; // 之前也出現過賣出訊號，後來不算了
  isMissedLate: boolean; // 不算了是因為大盤弱那條過了期限，不是狀況變好
  shareChange: CheckupShareChange | null; // 買進後股數沒有變過是 null
  worseDate: CheckupWorseDate | null; // 只有沒填日期才會有
  priceNow: number; // 均價換算成現在的水準；沒有配股、減資就是輸入的均價
  waitedDays: number; // 等收紅等了幾個交易日，跌破當天是 0
  breachDate: string | null; // 哪天收盤跌到出場價（之後在等收紅，或已經該賣）；沒有是 null
  breachPrice: number | null; // 那天要比的出場價；之後出場價可能又提高
  lastPrice: number;
  highPrice: number; // 買進後的最高收盤價
  lossPrice: number; // 停損價
  stopPrice: number; // 出場價：停損價和移動停利價裡較高的，只升不降
  stopBasis: PlanHolding['stopBasis'];
  bufferPercent: number; // 再跌幾 % 會碰到出場價；負數代表已經跌破
  profit: CheckupProfit; // 照收盤價賣；不含已經領到的股利
  hasDividend: boolean; // 買進後有配息
  stopProfit: CheckupProfit; // 在出場價賣
  chip: PlanChip;
  hasChipData: boolean; // 有沒有籌碼資料；剛上市的可能沒有
  hasRevenueData: boolean;
  warnings: PlanWarning[];
  belowDays: number | null; // 大盤連續在季線下幾天；讀不到大盤資料是 null
  stopIfWarned: number | null; // 如果出現警訊，出場價會提高到多少；不會變就是 null
  stopIfWeak: number | null; // 如果籌碼轉弱，出場價會提高到多少；不會變就是 null
  recent: CheckupDay[]; // 最近幾天的結論，新的在前面
  notes: string[]; // 使用前要注意的事
}

/** 畫面上的一張健檢卡片；檢查中的 result 和 error 都是空的 */
export interface CheckupEntry {
  input: CheckupInput;
  result: CheckupResult | null;
  error: string;
}

/** 檢查項目的狀態：OK 沒事、NOTE 要留意、BAD 碰到出場條件、NONE 沒有資料 */
export type CheckStatus = 'OK' | 'NOTE' | 'BAD' | 'NONE';

export interface CheckItem {
  title: string;
  status: CheckStatus;
  detail: string;
}

/** 判斷基準的一列 */
export interface CheckupCriterion {
  title: string;
  rule: string; // 怎麼判斷
  why: string; // 為什麼這樣定
}
