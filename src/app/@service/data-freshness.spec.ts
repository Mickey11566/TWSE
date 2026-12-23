import { freshnessNote, isChipStale } from './data-freshness';

/** 台灣時間 → Date */
const tw = (text: string) => new Date(`${text}:00+08:00`);

describe('freshnessNote', () => {
  it('今天的資料已經更新：不提醒', () => {
    expect(freshnessNote('2026/12/23', tw('2026-12-23T20:00'))).toBeNull();
    expect(freshnessNote('2026/12/23', tw('2026-12-24T08:00'))).toBeNull();
  });

  it('晚上 7 點半後還是昨天的資料：警告不要照著做', () => {
    const note = freshnessNote('2026/12/22', tw('2026-12-23T19:30'));
    expect(note?.isWarning).toBeTrue();
    expect(note?.text).toContain('資料只到 2026/12/22，2026/12/23 的還沒更新');
  });

  it('開盤後到更新前：說明這份是給今天用的', () => {
    const note = freshnessNote('2026/12/22', tw('2026-12-23T10:00'));
    expect(note?.isWarning).toBeFalse();
    expect(note?.text).toContain('給今天用的');
  });

  it('週末看星期五的資料：不提醒；星期四的就警告', () => {
    expect(freshnessNote('2026/12/25', tw('2026-12-27T21:00'))).toBeNull();
    expect(freshnessNote('2026/12/24', tw('2026-12-26T09:00'))?.isWarning).toBeTrue();
  });

  it('星期一收盤前看星期五的資料：不警告', () => {
    expect(freshnessNote('2026/12/25', tw('2026-12-28T08:00'))).toBeNull();
    expect(freshnessNote('2026/12/25', tw('2026-12-28T12:00'))?.isWarning).toBeFalse();
  });
});

describe('isChipStale', () => {
  it('正常用上一週的資料：不提醒，春節連假隔兩週也不提醒', () => {
    expect(isChipStale('2026/12/18', '2026/12/28')).toBeFalse();
    expect(isChipStale('2027/02/04', '2027/02/19')).toBeFalse();
  });

  it('兩週都沒更新，或完全沒有籌碼資料：要提醒', () => {
    expect(isChipStale('2026/12/18', '2027/01/04')).toBeTrue();
    expect(isChipStale(null, '2026/12/28')).toBeTrue();
  });
});
