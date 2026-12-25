import { isTradingDay, nextTradingDay, previousTradingDay, shortDate } from './trading-days';

describe('trading-days', () => {
  it('週末、國定假日、春節前只辦結算的兩天都沒開盤', () => {
    expect(['2026/12/25', '2026/12/26', '2027/02/02', '2027/04/06'].filter(isTradingDay)).toEqual([]);
    expect(['2026/12/24', '2026/12/28', '2027/02/01', '2027/02/11'].every(isTradingDay)).toBeTrue();
  });

  it('找下一個交易日：跳過連假，也會跨年', () => {
    expect(nextTradingDay('2026/12/23')).toBe('2026/12/24');
    expect(nextTradingDay('2026/12/24')).toBe('2026/12/28');
    expect(nextTradingDay('2026/12/31')).toBe('2027/01/04');
    expect(nextTradingDay('2027/02/01')).toBe('2027/02/11');
  });

  it('找上一個交易日', () => {
    expect(previousTradingDay('2026/12/28')).toBe('2026/12/24');
    expect(previousTradingDay('2027/01/04')).toBe('2026/12/31');
  });

  it('日期後面加星期', () => {
    expect(shortDate('2026/12/28')).toBe('12/28（一）');
  });
});
