import {
  byPriority,
  monthlyReturns,
  monthlyStats,
  PORTFOLIO_SLOTS,
  positionPercent,
  reportMonthlyReturns,
  simulatePortfolio,
  strategyStats,
} from './portfolio';
import type { TradeRecord } from '../models/backtest.model';
import type { Report } from '../models/report.model';

/** 波動度 2.5% ＝ 剛好買一份（資金 ÷ 檔數） */
const trade = (
  code: string,
  entryDate: string,
  exitDate: string | null,
  returnPercent: number,
  volatility: number | null = 2.5,
): TradeRecord => ({
  code,
  name: code,
  side: 'LONG',
  signalDate: '',
  volatility,
  entryDate,
  entryPrice: 100,
  status: exitDate ? 'PROFIT' : 'OPEN',
  stopPrice: null,
  exitReason: null,
  exitDate,
  exitPrice: null,
  lastPrice: 100,
  returnPercent,
});
const DAYS = ['2026/01/29', '2026/01/30', '2026/02/02'];
const UNIT = 1 / PORTFOLIO_SLOTS;

describe('portfolio', () => {
  it('建議比重：波動小買多、波動大買少，有上下限；不知道波動度就買一份', () => {
    expect(positionPercent(2.5)).toBeCloseTo(UNIT * 100);
    expect(positionPercent(5)).toBeCloseTo(UNIT * 50);
    expect(positionPercent(0.5)).toBeCloseTo(UNIT * 125);
    expect(positionPercent(50)).toBeCloseTo(UNIT * 40);
    expect(positionPercent(null)).toBeCloseTo(UNIT * 100);
  });

  it('波動小的優先，不知道波動度的排最後', () => {
    const list = [trade('A', '', null, 0, null), trade('B', '', null, 0, 4), trade('C', '', null, 0, 2)];
    expect(list.sort(byPriority).map((t) => t.code)).toEqual(['C', 'B', 'A']);
  });

  it('每檔投入一份資金，出場後結算報酬', () => {
    const equity = simulatePortfolio([trade('A', DAYS[0], DAYS[1], 20)], () => 1.1, DAYS);
    expect(equity[0]).toBeCloseTo(1 + UNIT * 0.1); // 帳面 +10%
    expect(equity[1]).toBeCloseTo(1 + UNIT * 0.2); // 出場 +20%
    expect(equity[2]).toBeCloseTo(1 + UNIT * 0.2);
  });

  it('滿了就不買，波動小的先買', () => {
    const calm = Array.from({ length: PORTFOLIO_SLOTS }, (_, i) => trade(`C${i}`, DAYS[0], DAYS[1], 10));
    const wild = trade('X', DAYS[0], DAYS[1], -50, 3);
    expect(simulatePortfolio([wild, ...calm], () => 1, DAYS).at(-1)).toBeCloseTo(1.1);
  });

  it('作多：開盤賣掉的錢，當天開盤就能再買', () => {
    const first = Array.from({ length: PORTFOLIO_SLOTS }, (_, i) => trade(`A${i}`, DAYS[0], DAYS[1], 0));
    const next = trade('B', DAYS[1], DAYS[2], 12);
    expect(simulatePortfolio([...first, next], () => 1, DAYS).at(-1)).toBeCloseTo(1 + UNIT * 0.12);
  });

  it('作空：股價跌，淨值上升', () => {
    const short: TradeRecord = { ...trade('A', DAYS[0], null, 0), side: 'SHORT' };
    expect(simulatePortfolio([short], () => 0.9, DAYS).at(-1)).toBeCloseTo(1 + UNIT * 0.1);
  });

  it('月報酬用月底和上個月底比', () => {
    expect(monthlyReturns(DAYS, [1, 1.1, 1.21], ['2026-02'])).toEqual([10]);
  });

  it('算出累積、年化與最大回撤', () => {
    const s = monthlyStats([10, -20, ...new Array(10).fill(0)]);
    expect(s.totalPercent).toBeCloseTo(-12);
    expect(s.annualPercent).toBeCloseTo(-12);
    expect(s.maxDrawdownPercent).toBeCloseTo(-20);
  });

  it('策略成績：回撤用多次模擬的中間值，舊資料沒有這欄就從月報酬算', () => {
    const result = { monthly: [10, -20, ...new Array(10).fill(0)], annualRange: [0, 0] as [number, number], trades: 1, averagePercent: 1 };
    expect(strategyStats({ ...result, maxDrawdownPercent: -7.5 }).maxDrawdownPercent).toBe(-7.5);
    expect(strategyStats(result).maxDrawdownPercent).toBeCloseTo(-20);
  });

  it('從報表取出指定月份，缺月份就回傳 null', () => {
    const months = [1.5, -2, ...new Array(10).fill(null)];
    const report: Report = {
      title: '', intro: [], cards: [], footer: [],
      sections: [{ title: '', blocks: [{ kind: 'heatmap', rows: [{ year: '2026', months }] }] }],
    };
    expect(reportMonthlyReturns(report, ['2026-01', '2026-02'])).toEqual([1.5, -2]);
    expect(reportMonthlyReturns(report, ['2026-02', '2026-03'])).toBeNull();
  });
});
