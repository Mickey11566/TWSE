import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { EARLY_NOTE, FOREIGN_NOTE } from '../@service/chip-label';
import { INST_DATA_BASE } from '../@service/stock-info.service';
import { InstitutionalRankComponent, isStock, mergeSplitRows } from './institutional-rank.component';
import type { Category, InstMeta } from '../models/institutional-rank.model';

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

  /** 畫面上的文字；meta 給 null 代表抓不到 */
  function render(meta: InstMeta | null, category: Category = 'foreign'): string {
    TestBed.configureTestingModule({ imports: [InstitutionalRankComponent], providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(InstitutionalRankComponent);
    fixture.componentInstance.category.set(category);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    const row = { code: '2891', name: '中信金', market: 'TWSE', net_lots: 4650, ratio: 37.54, date: '2026-12-24' };
    http.expectOne(`${INST_DATA_BASE}/meta.json`).flush(meta, meta ? {} : { status: 404, statusText: 'Not Found' });
    if (category === 'main_force') http.expectOne(`${INST_DATA_BASE}/main_force_rankings.json`).flush({ date: row.date, windows: { 5: [{ ...row, days: 5 }, { ...row, code: '2409', name: '友達', net_lots: 9999, days: 2 }] } });
    else http.expectOne(`${INST_DATA_BASE}/top_${category}_change_5_up.json`).flush([row]);
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent!;
    expect(text).toContain('中信金');
    TestBed.resetTestingModule();
    return text;
  }

  it('晚一個交易日沒更新就提醒；換條件時版本說明會一起重讀', () => {
    jasmine.clock().install();
    try {
      jasmine.clock().mockDate(new Date('2026-12-28T12:00:00+08:00'));
      expect(render({ date: '2026-12-24', final: true })).not.toContain('資料只到');
      jasmine.clock().mockDate(new Date('2026-12-28T21:00:00+08:00'));
      expect(render({ date: '2026-12-24', final: true })).toContain('資料只到 2026/12/24，2026/12/28 的還沒更新，或那天臨時休市（例如颱風）。先不要依這個判斷。');
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('還沒到齊要標出來；最終版、日期不同、抓不到版本、主力分點都不標', () => {
    const early = render({ date: '2026-12-24', final: false });
    expect(early).toContain('資料截至 2026-12-24（還沒到齊）');
    expect(early).toContain(EARLY_NOTE);
    const onlyForeign = { date: '2026-12-24', final: false, flows_final: true }; // 只差外資持股：只影響外資那一類
    expect(render(onlyForeign)).toContain(FOREIGN_NOTE);
    const others = [
      render({ date: '2026-12-24', final: true }),
      render({ date: '2026-12-23', final: false }),
      render(null),
      render({ date: '2026-12-24', final: false }, 'main_force'),
      render(onlyForeign, 'trust'),
    ];
    expect(others.filter((t) => t.includes('還沒'))).toEqual([]);
    // 主力：中間缺幾天的不列，並說明有幾檔
    expect(others[3]).not.toContain('友達');
    expect(others[3]).toContain('另有 1 檔缺幾天');
  });
});
