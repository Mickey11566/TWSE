import { isStock, mergeSplitRows } from './institutional-rank.component';

describe('法人籌碼排行', () => {
  it('同一檔被拆成兩筆時合併並重新排序', () => {
    const rows = mergeSplitRows([
      { code: '2317', name: '鴻海', market: 'TWSE', net_lots: 80, n_brokers: 30 },
      { code: '6285', name: '啟碁', market: 'TWSE', net_lots: 60, n_brokers: 67 },
      { code: '6285', name: '啟碁', market: 'TWSE', net_lots: 50, n_brokers: 30 },
      { code: '50', name: '', market: '', net_lots: -5, n_brokers: 10 },
      { code: '0050', name: '元大台灣50', market: 'TWSE', net_lots: 20, n_brokers: 20 },
    ]);
    expect(rows.map((r) => [r.code, r.name, r.net_lots, r.n_brokers])).toEqual([
      ['6285', '啟碁', 110, 67],
      ['2317', '鴻海', 80, 30],
      ['0050', '元大台灣50', 15, 20],
    ]);
  });

  it('排除 ETF 時，0050 這類 4 碼 ETF 也要排除', () => {
    expect(['2330', '0050', '00632R'].map(isStock)).toEqual([true, false, false]);
  });
});
