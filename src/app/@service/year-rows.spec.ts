import { yearRows } from './year-rows';

describe('yearRows', () => {
  it('每月淨值換成一年一列，最新的年份在最前面；沒有資料的月份是空的', () => {
    const rows = yearRows([
      { month: '2025/11', equity: 1.1, market: 1 },
      { month: '2025/12', equity: 0.99, market: 1.2 },
      { month: '2026/02', equity: 1.98, market: 0.6 },
    ]);
    expect(rows.map((r) => [r.year, Math.round(r.total), Math.round(r.market)])).toEqual([['2026', 100, -50], ['2025', -1, 20]]);
    expect(rows[1].months.map((m) => m && Math.round(m))).toEqual([...Array(10).fill(null), 10, -10]);
    expect(rows[0].months.map((m) => m && Math.round(m)).slice(0, 3)).toEqual([null, 100, null]);
  });
});
