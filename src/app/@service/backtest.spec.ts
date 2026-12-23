import { BACKTEST_CONFIGS, isClosed, netReturnPercent, runBacktest, summarizeTrades } from './backtest';
import type { BacktestConfig, DailyBars, TradeSide } from '../models/backtest.model';

const NO_COST = { feePercent: 0, taxPercent: 0, borrowFeePercent: 0, slippagePercent: 0 };
/** 不算成本的設定，方便驗證價格邏輯：收盤判斷，停損 10%、回落 15% */
const CLOSE_RULE: BacktestConfig = { ...NO_COST, stopLossPercent: 10, trailingPercent: 15, exitOnClose: true };
/** 盤中碰到就出場：停損 7%、反彈 10% */
const INTRADAY_RULE: BacktestConfig = { ...NO_COST, stopLossPercent: 7, trailingPercent: 10, exitOnClose: false };

type Row = [number, number, number, number];
/** 快速做日 K：每天 [開, 高, 低, 收] */
function bars(rows: Row[], extra: Partial<DailyBars> = {}): DailyBars {
  return {
    dates: rows.map((_, i) => `2026/01/${String(i + 1).padStart(2, '0')}`),
    opens: rows.map((r) => r[0]),
    highs: rows.map((r) => r[1]),
    lows: rows.map((r) => r[2]),
    closes: rows.map((r) => r[3]),
    ...extra,
  };
}
/** 一天只有一個價格 */
const flat = (...prices: number[]): Row[] => prices.map((p) => [p, p, p, p]);
const run = (rows: Row[], extra?: Partial<DailyBars>, side: TradeSide = 'LONG', signals = [0]) =>
  runBacktest('2330', '台積電', bars(rows, extra), signals, side, side === 'LONG' ? CLOSE_RULE : INTRADAY_RULE);

describe('backtest 作多', () => {
  it('訊號隔天開盤買進；從最高收盤價回落 15%，隔天開盤賣出', () => {
    const [t] = run([[98, 100, 97, 99], [100, 105, 99, 104], [120, 125, 118, 120], [115, 116, 101, 102], [101, 103, 100, 102]]);
    expect([t.signalDate, t.entryDate, t.entryPrice]).toEqual(['2026/01/01', '2026/01/02', 100]);
    // 最高收盤 120，出場價 102，第 4 天收盤 102 碰到 → 第 5 天開盤 101 賣
    expect([t.status, t.exitReason, t.exitDate, t.exitPrice, t.returnPercent]).toEqual([
      'PROFIT', 'TRAILING', '2026/01/05', 101, 1,
    ]);
  });

  it('收盤比買進價低 10% 就停損；只有盤中跌破不算', () => {
    const [held] = run([...flat(100), [100, 101, 85, 95]]);
    expect(held.status).toBe('OPEN');
    const [t] = run([...flat(100), [100, 101, 89, 90], [88, 90, 87, 89]]);
    expect([t.status, t.exitReason, t.exitPrice, t.returnPercent]).toEqual(['LOSS', 'STOP', 88, -12]);
  });

  it('最後一天收盤才跌破 → 準備出場，還沒賣', () => {
    const [t] = run([...flat(100, 100), [100, 100, 88, 89]]);
    expect([t.status, t.exitDate, t.exitReason, t.returnPercent]).toEqual(['EXITING', null, 'STOP', -11]);
    expect(isClosed(t)).toBeFalse();
  });

  it('持有中會給出場價，跟著最高收盤價往上調', () => {
    expect(run(flat(100, 100, 104))[0].stopPrice).toBe(90); // 104 回落 15% 是 88.4，停損 90 比較高
    expect(run(flat(100, 100, 140, 130))[0].stopPrice).toBe(119); // 140 × 0.85
  });

  it('報酬含股利，除息下跌不會誤觸停損', () => {
    // 除息 20 元：100 → 80，還原後沒有漲跌
    const [t] = run(flat(100, 100, 80), { adjusts: [0.8, 0.8, 1] });
    expect([t.status, t.returnPercent, t.lastPrice, t.stopPrice]).toEqual(['OPEN', 0, 80, 72]);
  });

  it('訊號出現在最後一天 → 待進場，記下波動度，不算報酬', () => {
    const [t] = run(flat(100), { volatility: [2.345] });
    expect([t.status, t.entryDate, t.returnPercent, t.volatility]).toEqual(['PENDING', null, 0, 2.35]);
  });

  it('持有中不重複進場，出場後才接下一個訊號', () => {
    const trades = run(flat(100, 100, 100, 85, 85, 86, 86), {}, 'LONG', [0, 1, 5]);
    expect(trades.map((t) => t.entryDate)).toEqual(['2026/01/02', '2026/01/07']);
  });

  it('剛好跌到出場價也算（不受小數誤差影響）', () => {
    const [t] = run(flat(12.3, 12.3, 11.07, 11));
    expect(t.exitReason).toBe('STOP');
  });
});

describe('backtest 作空', () => {
  const short = (rows: Row[], extra?: Partial<DailyBars>) => run(rows, extra, 'SHORT')[0];

  it('盤中漲 7% 就停損回補；跳空更高只能用開盤價', () => {
    const t = short([...flat(100), [100, 108, 99, 104]]);
    expect([t.status, t.exitReason, t.exitPrice, t.returnPercent]).toEqual(['LOSS', 'STOP', 107, -7]);
    expect(short([...flat(100, 100), [112, 113, 110, 111]]).exitPrice).toBe(112);
  });

  it('從最低收盤價反彈 10% 就回補', () => {
    const t = short([...flat(100, 100, 80), [82, 89, 81, 88]]);
    expect([t.status, t.exitReason, t.exitPrice, t.returnPercent]).toEqual(['PROFIT', 'TRAILING', 88, 12]);
  });

  it('除息造成的下跌不算獲利', () => {
    const t = short(flat(100, 100, 75), { adjusts: [0.75, 0.75, 1] });
    expect([t.status, t.returnPercent]).toEqual(['OPEN', 0]);
  });
});

describe('backtest 成本與總結', () => {
  it('買 100 賣 100：作多約賠 0.78%，作空多一筆融券手續費', () => {
    expect(netReturnPercent(100, 100, BACKTEST_CONFIGS.LONG)).toBeCloseTo(-0.783, 3);
    expect(netReturnPercent(100, 100, BACKTEST_CONFIGS.SHORT, 'SHORT')).toBeCloseTo(-0.865, 3);
  });

  it('預設規則：作多收盤判斷，停損 10%、回落 15%', () => {
    expect(BACKTEST_CONFIGS.LONG).toEqual(jasmine.objectContaining({ stopLossPercent: 10, trailingPercent: 15, exitOnClose: true }));
  });

  it('總結：勝率、平均賺賠、持有中與待進場分開算', () => {
    const win = run(flat(100, 100, 200, 160, 160));
    const loss = run(flat(100, 100, 80, 80));
    const open = run(flat(100, 100, 110));
    const pending = run(flat(100));
    const s = summarizeTrades([...win, ...loss, ...open, ...pending]);
    expect([s.totalTrades, s.pendingCount, s.profitCount, s.lossCount, s.openCount]).toEqual([3, 1, 1, 1, 1]);
    expect([s.winRate, s.averageWinPercent, s.averageLossPercent]).toEqual([50, 60, -20]);
    expect([s.closedReturnPercent, s.openReturnPercent, s.averageReturnPercent, s.costPercent]).toEqual([40, 10, 16.67, 0]);
  });
});
