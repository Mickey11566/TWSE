import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { EARLY_NOTE, FOREIGN_NOTE } from '../@service/chip-label';
import { INST_DATA_BASE } from '../@service/stock-info.service';
import { InstitutionalRankComponent, isStock, rankBigHolders } from './institutional-rank.component';
import type { Category, InstMeta } from '../models/institutional-rank.model';

describe('法人籌碼排行', () => {
  it('排除 ETF 時，0050 這類 4 碼 ETF 也要排除', () => {
    expect(['2330', '0050', '00632R'].map(isStock)).toEqual([true, false, false]);
  });

  it('大戶持股：照增減排；沒有以前的資料時照比例排，每週公布所以不會說今天還沒更新', () => {
    const stock = (code: string, ratio: number, change_1?: number) => ({ code, name: code, market: 'TWSE', ratio, holders: 3, change_1 });
    const rows = [stock('2330', 84, 0.5), stock('2317', 66, 2), stock('2454', 50, -1), stock('6870', 90)]; // 6870 剛分割，沒有增減
    const file = { date: '2026-12-31', since: { 1: '2026-12-24' }, rows };
    expect(rankBigHolders(file, 1, 'up').rows.map((r) => r.code)).toEqual(['2317', '2330']);
    expect(rankBigHolders(file, 1, 'down').rows.map((r) => r.code)).toEqual(['2454']);
    expect(rankBigHolders(file, 4, 'up')).toEqual({ rows: [rows[3], rows[0], rows[1], rows[2]], since: '' });

    TestBed.configureTestingModule({ imports: [InstitutionalRankComponent], providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    const text = (now: string) => {
      jasmine.clock().install().mockDate(new Date(now));
      const fixture = TestBed.createComponent(InstitutionalRankComponent);
      fixture.componentInstance.category.set('big_holders');
      fixture.detectChanges();
      const http = TestBed.inject(HttpTestingController);
      http.expectOne(`${INST_DATA_BASE}/meta.json`).flush({ date: '2026-12-31', final: false });
      http.expectOne(`${INST_DATA_BASE}/big_holders.json`).flush(file);
      fixture.detectChanges();
      jasmine.clock().uninstall();
      return (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
    };
    const normal = text('2027-01-22T21:00:00+08:00');
    expect(normal).toContain('+2.00');
    expect(normal).toContain('增減和 2026-12-24 比');
    expect(normal).not.toContain('還沒');
    expect(normal).not.toContain('沒有更新');
    expect(text('2027-01-25T21:00:00+08:00')).toContain('超過三週沒有更新');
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
    http.expectOne(`${INST_DATA_BASE}/top_${category}_change_5_up.json`).flush([row]);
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

  it('還沒到齊要標出來；最終版、日期不同、抓不到版本都不標', () => {
    jasmine.clock().install().mockDate(new Date('2026-12-24T21:00:00+08:00')); // 不固定的話，過幾天會多出「還沒更新」的提醒
    const early = render({ date: '2026-12-24', final: false });
    expect(early).toContain('資料截至 2026-12-24（還沒到齊）');
    expect(early).toContain(EARLY_NOTE);
    const onlyForeign = { date: '2026-12-24', final: false, flows_final: true }; // 只差外資持股：只影響外資那一類
    expect(render(onlyForeign)).toContain(FOREIGN_NOTE);
    const others = [
      render({ date: '2026-12-24', final: true }),
      render({ date: '2026-12-23', final: false }),
      render(null),
      render(onlyForeign, 'trust'),
    ];
    jasmine.clock().uninstall();
    expect(others.filter((t) => t.includes('還沒'))).toEqual([]);
  });
});
