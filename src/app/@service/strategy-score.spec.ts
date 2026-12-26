import { parseReport } from './report-parser';
import { addMarket, marketYears, scoreOf } from './strategy-score';

const stats = (items: [string, string][]) => `<div class="stats">${items.map(([l, v]) => `<div class="stat-card"><div class="label">${l}</div><div class="value">${v}</div></div>`).join('')}</div>`;
const REPORT = parseReport(`<div class="container"><h2>績效總覽</h2>${stats([['年化報酬率', '+46.0%'], ['最大回撤', '-26.0%'], ['完成交易數', '827'], ['勝率', '54.3%'], ['平均報酬/筆', '+3.48%']])}
  <h2>模擬帳戶目前持股</h2><table><tr><th>股票</th></tr><tr><td>3661</td></tr><tr><td>2603</td></tr></table>
  <h2>資金曲線</h2>${stats([['0050 年化報酬', '+25.6%'], ['0050 最大回撤', '-33.8%']])}
  <h2>月度報酬熱圖</h2><table><tr><th>月份</th><th>月報酬</th></tr><tr><td>2019-04</td><td>-7.0%</td></tr><tr><td>2020-01</td><td>+1.0%</td></tr><tr><td>2022-01</td><td>+1.0%</td></tr></table></div>`);

describe('scoreOf', () => {
  it('讀出策略和同期 0050 的成績，以及從哪個月開始模擬', () => {
    expect(scoreOf(REPORT, 'surge-pro')).toEqual({
      strategy: 'surge-pro', from: '2019/04', simulated: { annual: '+46.0%', drawdown: '-26.0%', marketAnnual: '+25.6%', marketDrawdown: '-33.8%' },
      winRate: '54.3%', trades: '827', averagePercent: '+3.48%', holdings: 2,
    });
  });

  it('報表讀不到成績時是 null，不顯示空的卡片', () => {
    expect(scoreOf(parseReport('<div class="container"><h2>績效總覽</h2><p>沒有</p></div>'), 'guard')).toBeNull();
  });
});

describe('addMarket', () => {
  it('每月報酬加上同期 0050：以前的固定，2022 年起用操作單的資料', () => {
    const years = marketYears({ 2019: 20.5, 2020: 31.1 }, [{ month: '2021/12', equity: 1, market: 1 }, { month: '2022/12', equity: 1, market: 0.8 }]);
    const block = addMarket(REPORT, years).sections.flatMap((s) => s.blocks).find((b) => b.kind === 'heatmap');
    if (block?.kind !== 'heatmap') throw new Error('應為熱圖');
    expect(block.rows.map((r) => [r.year, r.market && Math.round(r.market)])).toEqual([['2019', 21], ['2020', 31], ['2022', -20]]);
  });
});
