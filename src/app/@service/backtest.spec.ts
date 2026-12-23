import { netReturnPercent, runBacktest, summarizeTrades } from './backtest';
import type { BacktestConfig, DailyBars } from '../models/backtest.model';

/** 不算成本的設定，方便驗證價格邏輯 */
const NO_COST: BacktestConfig = { stopLossPercent: 5, takeProfitPercent: 20, feePercent: 0, taxPercent: 0 };

/** 快速做日 K：每天 [開, 高, 低, 收] */
function bars(rows: [number, number, number, number][]): DailyBars {
  return {
    dates: rows.map((_, i) => `2026/01/${String(i + 1).padStart(2, '0')}`),
    opens: rows.map((r) => r[0]),
    highs: rows.map((r) => r[1]),
    lows: rows.map((r) => r[2]),
    closes: rows.map((r) => r[3]),
  };
}

describe('backtest', () => {
  it('訊號隔天開盤買進，漲到 +20% 停利並記錄達成日期', () => {
    const b = bars([
      [98, 100, 97, 99], // 第 1 天收盤出訊號
      [100, 105, 99, 104], // 第 2 天開盤 100 買進
      [104, 121, 103, 118], // 盤中碰到 120 → 停利
    ]);
    const [t] = runBacktest('2330', '台積電', b, [0], NO_COST);
    expect(t.signalDate).toBe('2026/01/01');
    expect(t.entryDate).toBe('2026/01/02');
    expect(t.entryPrice).toBe(100);
    expect(t.status).toBe('TAKE_PROFIT');
    expect(t.exitDate).toBe('2026/01/03');
    expect(t.exitPrice).toBe(120);
    expect(t.returnPercent).toBe(20);
  });

  it('買進當天盤中就跌到 -5% 也會停損', () => {
    const b = bars([
      [100, 100, 100, 100],
      [100, 101, 94, 96],
    ]);
    const [t] = runBacktest('A', 'A', b, [0], NO_COST);
    expect(t.status).toBe('STOP_LOSS');
    expect(t.exitDate).toBe('2026/01/02');
    expect(t.exitPrice).toBe(95);
  });

  it('跳空跌破停損，用開盤價出場（賠得比 5% 多）', () => {
    const b = bars([
      [100, 100, 100, 100],
      [100, 101, 99, 100],
      [90, 92, 88, 91],
    ]);
    const [t] = runBacktest('A', 'A', b, [0], NO_COST);
    expect(t.status).toBe('STOP_LOSS');
    expect(t.exitPrice).toBe(90);
    expect(t.returnPercent).toBe(-10);
  });

  it('同一天同時碰到停損與停利，保守當作停損', () => {
    const b = bars([
      [100, 100, 100, 100],
      [100, 125, 90, 110],
    ]);
    expect(runBacktest('A', 'A', b, [0], NO_COST)[0].status).toBe('STOP_LOSS');
  });

  it('訊號出現在最後一天 → 待進場，不算報酬', () => {
    const b = bars([[100, 100, 100, 100]]);
    const [t] = runBacktest('A', 'A', b, [0], NO_COST);
    expect(t.status).toBe('PENDING');
    expect(t.entryDate).toBeNull();
    expect(t.returnPercent).toBe(0);
  });

  it('還沒出場的是持有中，用最新收盤價算報酬', () => {
    const b = bars([
      [100, 100, 100, 100],
      [100, 104, 99, 103],
      [103, 111, 102, 110],
    ]);
    const [t] = runBacktest('A', 'A', b, [0], NO_COST);
    expect(t.status).toBe('OPEN');
    expect(t.exitDate).toBeNull();
    expect(t.returnPercent).toBe(10);
  });

  it('持有中不重複進場，出場後才接下一個訊號', () => {
    const b = bars([
      [100, 100, 100, 100], // 0 訊號
      [100, 101, 99, 100], // 1 買進（同時又有訊號 → 略過）
      [99, 99, 94, 94], // 2 停損
      [94, 95, 93, 95], // 3 訊號
      [95, 96, 94, 96], // 4 買進
    ]);
    const trades = runBacktest('A', 'A', b, [0, 1, 3], NO_COST);
    expect(trades.map((t) => t.entryDate)).toEqual(['2026/01/02', '2026/01/05']);
  });

  it('扣成本：買 100 賣 100 會小賠約 0.585%', () => {
    const cfg: BacktestConfig = { stopLossPercent: 5, takeProfitPercent: 20, feePercent: 0.1425, taxPercent: 0.3 };
    expect(netReturnPercent(100, 100, cfg)).toBeCloseTo(-0.584, 2);
  });

  it('獲利總結：勝率、報酬加總、成本、待進場不列入', () => {
    const one = (rows: [number, number, number, number][]) => runBacktest('X', 'X', bars(rows), [0])[0];
    const win = one([[100, 100, 100, 100], [100, 120, 100, 120]]);
    const loss = one([[100, 100, 100, 100], [100, 100, 95, 95]]);
    const pending = one([[100, 100, 100, 100]]);
    const s = summarizeTrades([win, loss, pending]);
    expect(s.totalTrades).toBe(2);
    expect(s.pendingCount).toBe(1);
    expect(s.takeProfitCount).toBe(1);
    expect(s.stopLossCount).toBe(1);
    expect(s.winRate).toBe(50);
    // 未扣成本 +20 -5 = 15；扣成本後少一點
    expect(s.closedReturnPercent).toBeLessThan(15);
    expect(s.costPercent).toBeGreaterThan(1);
  });
});
