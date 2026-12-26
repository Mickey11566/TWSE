import type { ChipState, PlanChip, PlanWarning } from '../models/plan.model';

/** 操作單和持股健檢共用的文字、顏色和研究數字 */

export const CHIP_NAMES: Record<ChipState, string> = { STRONG: '偏強', NORMAL: '普通', WEAK: '偏弱' };

/** 每條規則有多少用：拿掉它，年化少幾 %、最大回撤多幾 %；240 組隨機數字的平均（2026/12/26 用官方股價算），改規則時要一起重算 */
export const RULE_VALUES = {
  calm: { name: '挑波動小的（改成隨機挑）', annual: -2.6, drawdown: 4.6 },
  market: { name: '看大盤季線（季線下也買）', annual: -2.1, drawdown: 9.3 },
  chipStrong: { name: '籌碼偏強放寬停利、多買一點', annual: -1, drawdown: -0.5 },
  waitRed: { name: '等收紅再賣', annual: -1.6, drawdown: 1.7 },
  rebound: { name: '急跌反彈單', annual: -1.1, drawdown: -0.1 },
  warning: { name: '四種警訊縮緊停利', annual: -1.3, drawdown: 1.6 },
  chipWeak: { name: '籌碼偏弱縮緊停利', annual: -0.9, drawdown: 0.6 },
  marketExit: { name: '大盤弱時先賣賠錢的', annual: -0.5, drawdown: 0.8 },
  closeBuy: { name: '收盤買（改成開盤買）', annual: -0.2, drawdown: 0.4 },
  stopLoss: { name: '停損 10%', annual: -0.2, drawdown: 0.4 },
};

/** 忍不住自己改規則，會差多少；算法同上 */
export const IMPULSE_VALUES = {
  sellEarly: { name: '漲 20% 就先賣', annual: -5.4, drawdown: -0.3 },
  panic: { name: '大盤一天跌 3% 就全部賣掉', annual: -2.3, drawdown: 1.8 },
  holdOn: { name: '跌破出場價不賣，再看 10 天', annual: -2.1, drawdown: 4.4 },
  pause: { name: '10 天內賠 4 檔，就停買 10 天', annual: -0.5, drawdown: 0.7 },
  averageDown: { name: '跌 5% 就加碼攤平', annual: -0.4, drawdown: 1.1 },
};

/** 正數前面加上 + */
export const signed = (value: number) => (value > 0 ? '+' : '');

/** 紅漲綠跌 */
export const priceTone = (value: number) => (value > 0 ? 'price-up' : value < 0 ? 'price-down' : '');

/** 籌碼的數字，例如「法人 +4.3%、融資 2.1%」；沒資料的不列 */
export function chipDetail({ flowPercent, marginPercent }: PlanChip): string {
  const flow = flowPercent === null ? [] : [`法人 ${signed(flowPercent)}${flowPercent}%`];
  const margin = marginPercent === null ? [] : [`融資 ${marginPercent}%`];
  return [...flow, ...margin].join('、') || '沒有資料';
}

/** 警訊的簡短說明，例如「營收年減 12%」「12/18 爆量見頂」 */
export function warningText({ type, percent = 0, date = '' }: PlanWarning): string {
  return {
    REVENUE: `營收年減 ${Math.abs(percent)}%`,
    FAR: `比季線高 ${Math.round(percent)}%`,
    CLIMAX: `${date.slice(5)} 爆量見頂`,
    PLUNGE: `${date.slice(5)} 爆量長黑`,
  }[type];
}

export function chipTone(state: ChipState): string {
  return { STRONG: 'bg-[#fbe9e6] text-[#b82e1f]', NORMAL: 'bg-[#f3eeed] text-body', WEAK: 'bg-[#e3f1ea] text-[#1d6b47]' }[state];
}
