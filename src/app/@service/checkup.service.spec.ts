import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { CheckupService } from './checkup.service';
import { StockInfoService } from './stock-info.service';
import { TechnicalAnalysisService } from './technical-analysis.service';
import type { CheckupInput, CheckupResult } from '../models/checkup.model';
import type { StockHistory } from '../models/triple-signal.model';

const DAYS = 300;
const fullDates = Array.from({ length: DAYS }, (_, i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10).replaceAll('-', '/'));
const flat = <T>(value: T) => new Array<T>(DAYS).fill(value);
const history: StockHistory = {
  closes: flat(100), opens: flat(100), highs: flat(100), lows: flat(100), volumes: flat(1_000_000), adjusts: flat(1), volatility: flat(3), dates: [], fullDates, startIndex: 0,
};
const months = ['2025/08'];
/** 每份檔案裡有哪些股票 */
const FILES: Record<string, string[]> = { '-otc': ['5274'], '-others': ['2603'], '': ['2330'] };

describe('CheckupService', () => {
  let http: HttpTestingController;
  let symbols: string[];

  beforeEach(() => {
    symbols = [];
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        { provide: StockInfoService, useValue: { latest$: of([{ code: '5371', date: '2026-08-21' }, { code: '6488', date: new Date().toISOString().slice(0, 10) }]) } },
        // 5274 是上櫃，其他是上市
        { provide: TechnicalAnalysisService, useValue: { getStockHistory: async (code: string, suffix: string) => (symbols.push(code + suffix), (suffix === '.TWO') === (code === '5274') ? history : null), listingDate: async (code: string) => (code === '7801' ? '2026/12/21' : null) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  /** 檢查一檔，回傳結果和讀了哪些籌碼、營收檔 */
  async function check(code: string, market: string, isBroken = false): Promise<{ result: CheckupResult | string; files: string[] }> {
    const input: CheckupInput = { code, name: '', market, price: 100, shares: 1000, date: fullDates[250] };
    const files: string[] = [];
    let result: CheckupResult | string | undefined;
    TestBed.inject(CheckupService).check(input).then((r) => (result = r));
    while (result === undefined) {
      await new Promise((r) => setTimeout(r));
      for (const request of http.match(() => true)) {
        const [, kind, suffix] = /data\/([a-z]+)(-[a-z]+)?\.json/.exec(request.request.url)!;
        if (kind !== 'plan') files.push(kind + (suffix ?? ''));
        const records = Object.fromEntries(FILES[suffix ?? ''].map((c) => [c, [1]]));
        const body = { plan: { dataDate: fullDates.at(-1), market: { belowDays: 0 } }, chips: { weeks: [fullDates.at(-1)], flow: records, margin: records }, revenue: { months, revenue: records } }[kind]!;
        if (isBroken) request.flush('<html>', { status: 404, statusText: 'Not Found' });
        else request.flush(body);
      }
    }
    return { result, files };
  }
  const hasData = (r: CheckupResult | string) => [(r as CheckupResult).hasChipData, (r as CheckupResult).hasRevenueData];

  it('上櫃讀上櫃的籌碼和營收，股價用 .TWO', async () => {
    const { result, files } = await check('5274', 'TPEX');
    expect([files, symbols, hasData(result)]).toEqual([['chips-otc', 'revenue-otc'], ['5274.TWO'], [true, true]]);
  });

  it('上市的先找其他產業，沒有再找電子股', async () => {
    const others = await check('2603', 'TWSE');
    expect([others.files, hasData(others.result)]).toEqual([['chips-others', 'revenue-others'], [true, true]]);
    const electronic = await check('2330', 'TWSE'); // 剛讀過的 chips-others 不用再讀
    expect([electronic.files, hasData(electronic.result)]).toEqual([['chips', 'revenue'], [true, true]]);
  });

  it('不知道是上市還是上櫃時，兩邊都找', async () => {
    const { result, files } = await check('5274', '');
    expect([symbols, files, hasData(result)]).toEqual([['5274.TW', '5274.TWO'], ['chips-others', 'chips', 'chips-otc', 'revenue-otc'], [true, true]]);
  });

  it('資料檔都讀不到，還是能用股價檢查；抓不到股價就說明原因', async () => {
    const { result } = await check('2330', 'TWSE', true);
    expect([(result as CheckupResult).verdict, (result as CheckupResult).belowDays, hasData(result)]).toEqual(['HOLD', null, [false, false]]);
    expect((await check('5274', 'TWSE')).result).toContain('抓不到這檔的股價');
    // 法人資料很久以前就停了的，是下市；最近還有的，只是一時抓不到
    expect((await check('5371', 'TPEX')).result).toContain('2026/08/21 以後就沒有交易資料，可能已經下市');
    expect((await check('6488', 'TPEX')).result).toContain('抓不到這檔的股價');
    // 剛上市櫃、股價不到 30 天的：說是哪天上市，先只看停損
    expect((await check('7801', 'TPEX')).result).toContain('2026/12/21 才上市（櫃），股價還不到 30 天');
    expect((await check('7801', 'TPEX')).result).toContain('收盤比均價低 10%（90 元）就準備賣');
  });
});
