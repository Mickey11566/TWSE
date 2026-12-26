import type { PriceWarning } from './triple-signal.model';

/** 資料是不是最新的提醒 */
export interface FreshnessNote {
  isWarning: boolean; // true：資料可能過期，不要照著做
  text: string;
}

/** 出場原因：STOP 比買進價低太多、TRAILING 從最高點回落太多、MARKET 大盤在季線下太久而且還在賠錢 */
export type PlanExitReason = 'STOP' | 'TRAILING' | 'MARKET';

/** 已出場的原因；REBOUND 是急跌反彈單抱滿天數，DELISTED 是下市，用最後的價格結清 */
export type PlanTradeReason = PlanExitReason | 'REBOUND' | 'DELISTED';

/** 籌碼狀態：偏強、普通、偏弱 */
export type ChipState = 'STRONG' | 'NORMAL' | 'WEAK';

/** 一檔股票這週的籌碼，用上一週的資料算 */
export interface PlanChip {
  state: ChipState;
  flowPercent: number | null; // 法人近 13 週買賣超占成交量幾 %；正數是買超，沒資料是 null
  marginPercent: number | null; // 融資使用率 %；沒資料或不能融資是 null
  trailingPercent: number; // 收盤從最高點回落幾 % 就賣；有警訊的已經縮緊
}

/** 某一天的籌碼狀態，還沒算停利幅度 */
export type DailyChip = Omit<PlanChip, 'trailingPercent'>;

/** 籌碼歷史檔 data/chips.json：每檔每週一筆，null 代表沒資料 */
export interface ChipHistory {
  weeks: string[]; // 每週最後一個交易日，由舊到新
  flow: Record<string, (number | null)[]>; // 代號 → 法人買賣超張數
  margin: Record<string, (number | null)[]>; // 代號 → 融資使用率（千分比）
}

/** 營收歷史檔 data/revenue.json：每檔每月一筆，null 代表沒資料 */
export interface RevenueHistory {
  /** 去年同月重編過的：代號 → 月份 → 公司那個月公布的「去年當月營收」（千元）；沒重編的不列 */
  base?: Record<string, Record<string, number>>;
  months: string[]; // YYYY/MM，由舊到新
  revenue: Record<string, (number | null)[]>; // 代號 → 千元
  since?: Record<string, string>; // 晚拿到的月份 → 哪天拿到的
}

/** 大盤弱的一段期間 YYYY/MM/DD；to 是資料的最後一天時，代表現在還沒結束 */
export interface WeakPeriod {
  from: string;
  to: string;
}

/** 一檔持股收盤後要看的資料；股價用還原股價 */
export interface HoldingDay {
  open: number;
  close: number;
  chipState: ChipState;
  hasWarning: boolean;
  isMarketExit: boolean; // 大盤連續在季線下，今天剛好滿規定的天數
}

/** 一檔持股目前的狀態；股價用還原股價 */
export interface HoldingState {
  price: number; // 買進價
  high: number; // 買進後的最高收盤價
  stop: number; // 出場價，只升不降
  breach: { reason: 'STOP' | 'TRAILING'; waited: number } | null; // 已經跌破出場價；waited 是等收紅等了幾天
  exitReason: PlanExitReason | null; // 有值代表隔天開盤要賣
}

/** 警訊：股價警訊，再加上 REVENUE 營收轉弱（percent 是近 3 個月營收比去年同期多幾 %，負數） */
export interface PlanWarning extends Omit<PriceWarning, 'type'> {
  type: PriceWarning['type'] | 'REVENUE';
}

/** 模擬持股；價格是實際股價，報酬含股利、已扣成本 */
export interface PlanHolding {
  code: string;
  name: string;
  entryDate: string; // YYYY/MM/DD
  entryPrice: number;
  lastPrice: number;
  returnPercent: number;
  weightPercent: number; // 目前占總資金幾 %
  highPrice: number; // 買進後的最高收盤價；再創新高，出場價就跟著提高
  stopPrice: number; // 出場價：收盤跌破這個價格，隔天開盤賣
  stopBasis: 'STOP' | 'TRAILING' | 'KEPT'; // 出場價用哪個算：STOP 買進價、TRAILING 最高收盤價、KEPT 之前提高過（只升不降）
  stopReturnPercent: number; // 在出場價賣掉的報酬；大於 0 是停利，小於 0 是停損
  exitReason: PlanExitReason | null; // 有值代表下個交易日開盤要賣
  waitedDays?: number | null; // 已經跌破出場價、在等收紅，等了幾個交易日（跌破當天是 0）；沒跌破或要賣了是 null
  warnings?: PlanWarning[]; // 今天有哪些警訊，停利縮緊中；舊資料沒有
  exDate?: string | null; // 下一次除權息是哪天；還沒公布是 null，舊資料沒有
  chip?: PlanChip; // 舊資料沒有
  isUnpublished?: boolean; // 網站漏了幾天沒更新，之後補算出來的：買單沒有公布過，平常沒有這個欄位
}

/** 今天符合條件的股票，照優先順序排 */
export interface PlanCandidate {
  code: string;
  name: string;
  lastPrice: number;
  volatility: number; // 平均每天震幅占股價幾 %
  averageAmount: number; // 20 日平均成交額（元）
  weightPercent: number; // 建議投入資金幾 %
  action: 'BUY' | 'HOLDING' | 'WAIT'; // 明天要買、已經持有、沒有空位或沒有現金先等
  buyPercent: number; // 明天實際投入總資金幾 %；現金不夠時會比建議的少，不用買是 0
  restrictedUntil: string | null; // 處置到哪一天（撮合變慢、要先付錢，很難買）；沒被處置是 null
  chip?: PlanChip; // 舊資料沒有
  warnings?: PlanWarning[]; // 舊資料沒有
  exDate?: string | null; // 下一次除權息是哪天；舊資料沒有
}

/** 已出場的交易 */
export interface PlanTrade {
  code: string;
  name: string;
  entryDate: string;
  entryPrice: number;
  exitDate: string;
  exitPrice: number;
  returnPercent: number;
  exitReason: PlanTradeReason;
  isUnpublished?: boolean; // 同 PlanHolding
  lateExit?: string; // 網站漏了幾天沒更新，賣單沒有公布過；寫哪一天的操作單才補上
}

/** 急跌反彈單的候選股：近幾天跌最多的排前面 */
export interface ReboundCandidate {
  code: string;
  name: string;
  lastPrice: number;
  changePercent: number; // 近 5 個交易日的漲跌 %
  action: PlanCandidate['action'];
  buyPercent: number; // 明天投入總資金幾 %，不用買是 0
  restrictedUntil: string | null; // 處置到哪一天；沒被處置是 null
}

/** 手上的反彈單 */
export interface ReboundHolding {
  code: string;
  name: string;
  entryDate: string;
  entryPrice: number;
  lastPrice: number;
  returnPercent: number;
  weightPercent: number;
  heldDays: number; // 抱了幾個交易日，買進那天算第 1 天
  isLeaving: boolean; // 抱滿了，下個交易日開盤賣
  isUnpublished?: boolean; // 同 PlanHolding
}

/** 大盤急跌時的反彈單 */
export interface PlanRebound {
  isActive: boolean; // 0050 跌得夠深，今天有啟動
  marketChangePercent: number; // 0050 近 10 個交易日的漲跌 %
  candidates: ReboundCandidate[];
  holdings: ReboundHolding[];
  stats: { trades: number; winRate: number; averagePercent: number }; // 模擬期間做過的反彈單
}

export interface PlanStats {
  annualPercent: number; // 平均年化報酬
  totalPercent: number; // 累積報酬
  maxDrawdownPercent: number; // 最大回撤，用每天的淨值算（負數）
}

/** 帳本裡的一筆持股 */
export interface PlanPosition {
  code: string;
  entryDate: string;
  amount: number; // 買進金額，以一開始的總資金為 1
  seen: string; // 最後一次有股價是哪一天，用來分辨下市和一時抓不到
  isRebound: boolean;
  isUnpublished?: boolean; // 同 PlanHolding
}

/** 以前的資料被修正，出場價和之前公布的不同 */
export interface StopChange {
  code: string;
  name: string;
  date: string; // 哪一天公布的
  before: number;
  after: number;
}

/** 操作單的帳本（scripts/plan-book.mjs）：下一天從這裡接著算，已經公布的買賣才不會被改寫 */
export interface PlanBook {
  key: string; // 規則的版本；規則改過就從頭模擬
  date: string;
  since?: string | null; // 帳本從哪天開始記；null 是不知道，舊資料沒有
  cash: number;
  decidedEquity: number; // 規則定案日的總資金
  positions: PlanPosition[];
  changed: StopChange[]; // 平常是空的
}

/** 某個月最後一個交易日的總資金和 0050（含息），都以模擬開始前為 1 */
export interface PlanMonth {
  month: string; // YYYY/MM
  equity: number;
  market: number;
}

/** 每日排程算好的操作單（scripts/plan.mjs 產生） */
export interface PlanData {
  generatedAt: string;
  dataDate: string; // 股價到哪一天
  startDate: string; // 回測從哪一天開始
  chipDate?: string | null; // 籌碼資料用到哪一週（那週最後一個交易日）
  revenueMonth?: string | null; // 營收用到哪個月 YYYY/MM
  missing?: number; // 這次有幾檔電子股抓不到股價，排名可能少了它們；正常是 0
  isRestrictedUnknown?: boolean; // 處置股名單抓不到，沒辦法標出哪幾檔很難買
  /** 0050 收盤、季線（實際股價）；belowDays 是連續在季線下幾個交易日，在季線上是 0；weakPeriods 是滿規定天數之後的期間（持股健檢用）；average20 是 20 日線（AI 量化策略頁用）。舊資料沒有這三個 */
  market: { close: number; average: number; average20?: number; isUp: boolean; belowDays?: number; weakPeriods?: WeakPeriod[] };
  cashPercent: number; // 目前現金占幾 %
  holdings: PlanHolding[];
  candidates: PlanCandidate[];
  closed: PlanTrade[]; // 新的在前面，含反彈單
  rebound?: PlanRebound; // 舊資料沒有
  stats: PlanStats & {
    annualRange: [number, number]; // 多次模擬的年化，去掉頭尾各 10%
    winRate: number; // 已出場中賺錢的比例 %
    averageWinPercent: number;
    averageLossPercent: number;
    /** 最賺的一筆，以及完全不買這檔時的年化；用來看成績是不是只靠一檔 */
    best: { code: string; name: string; returnPercent: number; annualWithout: number } | null;
  };
  marketStats: PlanStats; // 同期 0050 買進持有（含息）
  months?: PlanMonth[]; // 由舊到新，最後一個月算到 dataDate；舊資料沒有
  live: { days: number; percent: number; marketPercent: number }; // 規則定案後的交易日數、累積報酬、同期 0050
  book?: PlanBook; // 舊資料沒有
}
