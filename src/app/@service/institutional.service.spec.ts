import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { EARLY_NOTE } from './chip-label';
import { InstitutionalService } from './institutional.service';
import { INST_DATA_BASE } from './stock-info.service';
import type { InstMeta } from '../models/institutional-rank.model';
import type { InstLatest } from '../models/stock-info.model';

const stock = (code: string, change_20?: number | null, date = '2026-12-24'): InstLatest => ({ code, name: '', market: 'TWSE', date, change_20 });

describe('InstitutionalService', () => {
  /** 給 null 代表抓不到 */
  async function load(stocks: InstLatest[] | null, meta: InstMeta | null) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    const chips = firstValueFrom(TestBed.inject(InstitutionalService).chips$);
    const http = TestBed.inject(HttpTestingController);
    const failed = { status: 404, statusText: 'Not Found' };
    http.expectOne(`${INST_DATA_BASE}/meta.json`).flush(meta, meta ? {} : failed);
    http.expectOne(`${INST_DATA_BASE}/stock_three_inst_latest.json`).flush(stocks, stocks ? {} : failed);
    return chips;
  }

  it('只收最新一天、算得準的股票，並說明資料到齊了沒', async () => {
    const stocks = [stock('2330', -0.23), stock('3529', 6.15), stock('9999', 1, '2026-12-01'), stock('1234', null)];
    const chips = await load(stocks, { date: '2026-12-24', final: false });
    expect(chips).toEqual({ date: '2026-12-24', note: EARLY_NOTE, changes: new Map([['2330', -0.23], ['3529', 6.15]]) });
    expect((await load(stocks, { date: '2026-12-24', final: true }))!.note).toBe('');
    expect((await load(stocks, null))!.note).toBe(''); // 不知道是哪一版就不標
  });

  it('抓不到，或是還沒有增減欄位的舊資料：回傳 null', async () => {
    expect(await load(null, null)).toBeNull();
    expect(await load([stock('2330')], null)).toBeNull();
  });
});
