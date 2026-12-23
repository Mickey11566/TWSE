/**
 * 「操作單」的規則，網頁說明和 scripts/plan.mjs 共用，改這裡兩邊會一起變
 * 數字來自 2026/12/23 的研究（上市電子股 2008～2026 年），附近的數字成績差不多，不要再為了回測成績微調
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
  trailingPercent: 15, // 收盤從買進後最高收盤價回落幾 % 就賣
  maxWeightPercent: 25, // 單一股票占總資金超過幾 % 就提醒減碼；回測年化幾乎不變，但一檔出事時傷害較小
  checkDrawdownPercent: 30, // 總資金從最高點跌超過幾 % 就先停下來檢查；19 年回測最差 28%
  decidedOn: '2026/12/23', // 規則定案日，之後的成績另外累計；改規則時要一起改
  feePercent: 0.1425, // 手續費，買賣各一次
  taxPercent: 0.3, // 證交稅，賣出時收
  slippagePercent: 0.2, // 滑價，買賣各一次；抓得比其他頁面高，寧可低估成績
};

/** 波動 3% 的股票買一份（資金 ÷ 檔數）；越穩買越多，最多 1.5 份、最少 0.4 份 */
export const PLAN_SIZING = { baseVolatility: 3, min: 0.4, max: 1.5 };

/** 建議投入資金的比例 % */
export function planWeight(volatility: number): number {
  const { baseVolatility, min, max } = PLAN_SIZING;
  const units = Math.min(max, Math.max(min, baseVolatility / volatility));
  return (units / PLAN_RULES.slots) * 100;
}
