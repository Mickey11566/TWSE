import { findStock, suggestStocks } from './stock-search';

describe('找股票', () => {
  const stocks = new Map([['1519', '華城'], ['1605', '華新'], ['2344', '華邦電'], ['5274', '信驊'], ['0050', '元大台灣50']].map(([code, name]) => [code, { code, name, market: code === '5274' ? 'TPEX' : 'TWSE' }]));
  it('代號、完整名稱、部分名稱都可以；選單帶出來的「代號 名稱」也可以', () => {
    for (const text of ['1519', ' 1519 華城 ', '華城', '１５１９']) expect((findStock(text, stocks) as { code: string }).code).toBe('1519');
    expect(findStock('信', stocks)).toEqual({ code: '5274', name: '信驊', market: 'TPEX' });
  });

  it('找不到、符合好幾檔、ETF、沒填，都說明原因', () => {
    expect(findStock('華', stocks)).toContain('有 3 檔符合「華」');
    expect(findStock('9999', stocks)).toBe('找不到 9999，請確認代號');
    expect(findStock('台積', stocks)).toContain('請改用代號');
    expect(findStock('0050', stocks)).toContain('ETF 不適用');
    expect(findStock('  ', stocks)).toBe('請輸入股票代號或名稱');
  });

  it('名稱清單讀不到時，用代號還是可以查', () => {
    expect(findStock('1519', new Map())).toEqual({ code: '1519', name: '', market: '' });
  });

  it('打字時列出符合的個股，開頭就符合的排前面；沒打字就不列', () => {
    const list = (text: string) => suggestStocks(text, new Map([...stocks, ['1231', { code: '1231', name: '聯華食', market: 'TWSE' }]])).map((s) => s.code);
    expect(list('華')).toEqual(['1519', '1605', '2344', '1231']);
    expect([list('15'), list('00'), list(' ')]).toEqual([['1519'], [], []]);
  });
});
