import type { ChipState } from '../models/plan.model';

/**
 * 「操作單」的規則，網頁說明和 scripts/plan.mjs 共用，改這裡兩邊會一起變
 * 數字來自 2026/12/23、24 的研究（上市電子股 2008～2026 年），附近的數字成績差不多，不要再為了回測成績微調
 */
export const PLAN_RULES = {
  slots: 12, // 最多同時持有幾檔
  marketMaDays: 60, // 0050 收盤在幾日均線之上，才買新股
  yearHighDays: 240, // 一年最高點看幾個交易日
  nearHighPercent: 5, // 收盤離一年最高點幾 % 以內
  stockMaDays: 20, // 收盤要在幾日均線之上
  minVolumeLots: 500, // 當天成交量至少幾張
  minAverageAmount: 30_000_000, // 20 日平均成交額至少幾元；太冷門的實際上買不到
  /** 不買電信三雄：股價起伏太小，買了會占住位置好幾年。試過改用波動門檻，成績比較差 */
  excluded: [
    { code: '2412', name: '中華電' },
    { code: '3045', name: '台灣大' },
    { code: '4904', name: '遠傳' },
  ],
  stopLossPercent: 10, // 收盤比買進價低幾 % 就賣
  trailingPercent: 15, // 收盤從買進後最高收盤價回落幾 % 就賣；籌碼偏強、偏弱時改用 chip 裡的數字
  /** 跌破出場價那天常常跌過頭：先等一根紅K（收盤高於開盤），隔天開盤再賣；等滿這麼多個交易日還沒收紅也賣 */
  exitWaitDays: 3,
  /** 警訊：轉弱或過熱。有任何一項，停利的回落幅度就少幾個百分點；同時有好幾項也只算一次 */
  warning: {
    tightenPercent: 5, // 少幾個百分點
    revenueMonths: 3, // 營收轉弱：近幾個月的營收合計，比去年同期少
    farPercent: 50, // 漲太多：收盤比季線（marketMaDays 日均線）高幾 % 以上
    days: 10, // 下面兩種發生後，幾個交易日內（含當天）都算
    /** 爆量長黑：一天大跌又爆量，代表有人急著賣 */
    plunge: {
      dropPercent: 5, // 一天跌超過幾 %
      volumeTimes: 2, // 成交量超過前 20 天平均的幾倍
    },
    /** 爆量見頂：量突然暴增、盤中創新高，收盤卻掉到當天的下半部，代表有人趁高點大量賣出 */
    climax: {
      volumeTimes: 4, // 成交量超過前 20 天平均的幾倍
      highDays: 60, // 盤中創幾個交易日的新高
      closePosition: 0.5, // 收盤在當天高低點之間的位置，低於這個比例算收在下半部
    },
  },
  /** 籌碼狀態：每週更新一次，整週都用「上一週」的資料。附近的數字成績差不多，不要再微調 */
  chip: {
    flowWeeks: 13, // 法人（外資＋投信）買賣超看幾週
    volumeDays: 60, // 跟最近幾個交易日的成交量比
    flowPercent: 3, // 買超或賣超占成交量超過幾 % 才算
    marginHighPercent: 20, // 融資使用率超過幾 %：散戶借錢買太多，算偏弱
    marginLowPercent: 4, // 融資使用率低於幾 %：籌碼乾淨，算偏強
    weakTrailingPercent: 10, // 偏弱時，回落幾 % 就賣
    strongTrailingPercent: 18, // 偏強時，回落幾 % 才賣
    strongSize: 1.3, // 偏強時，買進金額乘幾倍
  },
  /** 大盤急跌時的反彈單：大家恐慌賣出時，跌最深的股票通常會先彈一下。和其他持股分開算，只抱幾天 */
  rebound: {
    marketDays: 10, // 0050 看幾個交易日的漲跌
    marketDropPercent: 8, // 0050 跌超過幾 % 才啟動
    stockDays: 5, // 個股看幾個交易日的漲跌
    stockDropPercent: 20, // 個股跌超過幾 % 才買；只跌 15%～20% 的，回測沒有賺頭
    slots: 3, // 最多同時持有幾檔
    sizePercent: 5, // 每檔投入總資金幾 %；買到 8% 年化會再高一點，但回撤也會變大
    holdDays: 3, // 買進那天算第 1 天，抱滿幾個交易日，隔天開盤賣
  },
  lockedPercent: 9.5, // 漲跌超過幾 % 當作鎖在漲跌停：漲停買不到，改買下一檔；反彈單跌停賣不掉，順延一天
  maxWeightPercent: 25, // 單一股票占總資金超過幾 % 就提醒減碼；回測年化幾乎不變，但一檔出事時傷害較小
  checkDrawdownPercent: 30, // 總資金從最高點跌超過幾 % 就先停下來檢查；19 年回測最差約 20%
  /** 模擬從哪一天空手開始。固定不動：如果每天往後移，一開始買到的股票會不同，今天的持股可能憑空變動 */
  simulateFrom: '2022/01/01',
  decidedOn: '2026/12/23', // 規則定案日，之後的成績另外累計；改規則時要一起改
  feePercent: 0.1425, // 手續費，買賣各一次
  taxPercent: 0.3, // 證交稅，賣出時收
  slippagePercent: 0.2, // 滑價，買賣各一次；抓得比其他頁面高，寧可低估成績
};

/** 波動 3% 的股票買一份（資金 ÷ 檔數）；越穩買越多，最多 1.5 份、最少 0.4 份 */
export const PLAN_SIZING = { baseVolatility: 3, min: 0.4, max: 1.5 };

/**
 * 判斷籌碼狀態；兩項裡只要一項不好就算偏弱，再看有沒有一項好
 * @param flowPercent 法人近 13 週買賣超占成交量幾 %；沒資料是 null
 * @param marginPercent 融資使用率 %；沒資料是 null
 */
export function chipState(flowPercent: number | null, marginPercent: number | null): ChipState {
  const { flowPercent: limit, marginHighPercent, marginLowPercent } = PLAN_RULES.chip;
  const flow = flowPercent ?? 0;
  if (flow < -limit || (marginPercent ?? 0) > marginHighPercent) return 'WEAK';
  if (flow > limit || (marginPercent ?? 100) < marginLowPercent) return 'STRONG';
  return 'NORMAL';
}

/** 這個狀態下，收盤從最高點回落幾 % 就賣；有警訊的再縮緊 */
export function trailingPercentOf(state: ChipState, hasWarning = false): number {
  const { weakTrailingPercent, strongTrailingPercent } = PLAN_RULES.chip;
  const percent = { STRONG: strongTrailingPercent, NORMAL: PLAN_RULES.trailingPercent, WEAK: weakTrailingPercent }[state];
  return hasWarning ? percent - PLAN_RULES.warning.tightenPercent : percent;
}

/** 建議投入資金的比例 %；籌碼偏強的多買一點 */
export function planWeight(volatility: number, state: ChipState = 'NORMAL'): number {
  const { baseVolatility, min, max } = PLAN_SIZING;
  const units = Math.min(max, Math.max(min, baseVolatility / volatility));
  return (units / PLAN_RULES.slots) * 100 * (state === 'STRONG' ? PLAN_RULES.chip.strongSize : 1);
}
