import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TechnicalAnalysisService } from './technical-analysis.service';
import type { TradeRecord } from '../models/backtest.model';

describe('TechnicalAnalysisService - 抓不到股價', () => {
  let service: TechnicalAnalysisService;
  let http: HttpTestingController;
  const quote = {
    code: '2330', name: '台積電', tradeVolume: 1_000_000,
    open: 100, high: 101, low: 99, close: 100, change: 1, previousClose: 99,
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withXhr()), provideHttpClientTesting()],
    });
    service = TestBed.inject(TechnicalAnalysisService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  const fail = () =>
    http.expectOne((r) => r.url.includes('/2330.TW?')).flush('', { status: 502, statusText: 'Bad Gateway' });

  it('不產生任何指標或訊號', async () => {
    const result = service.analyzeStock(quote);
    fail();
    expect(await result).toBeNull();
  });

  it('回測回傳 null，和「沒有符合的日子」區分開', async () => {
    const result = service.backtestStock('2330', '台積電');
    fail();
    expect(await result).toBeNull();
  });

  it('失敗不快取，下次會重新抓', async () => {
    const first = service.getStockHistory('2330');
    fail();
    await first;
    const second = service.getStockHistory('2330');
    fail();
    expect(await second).toBeNull();
  });
});

describe('TechnicalAnalysisService - 每日排程結果', () => {
  let service: TechnicalAnalysisService;
  let http: HttpTestingController;
  let saved: Record<string, string | null>;
  const KEYS = ['stockie_triple_trades_v4', 'stockie_triple_trades_time_v4'];
  const trade = (code: string) => ({ code, signalDate: '2026/12/01' }) as TradeRecord;

  beforeEach(() => {
    saved = Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    KEYS.forEach((k) => localStorage.removeItem(k));
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withXhr()), provideHttpClientTesting()],
    });
    service = TestBed.inject(TechnicalAnalysisService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    http.verify();
    KEYS.forEach((k) => (saved[k] === null ? localStorage.removeItem(k) : localStorage.setItem(k, saved[k]!)));
  });

  const load = (generatedAt: string, code: string) => {
    const result = service.loadDailyTrades();
    http
      .expectOne('data/triple-trades.json')
      .flush({ generatedAt, dataDate: '2026/12/22', total: 1, failed: 0, trades: [trade(code)] });
    return result;
  };
  const codes = () => service.getStoredTrades().map((t) => t.code);

  it('比目前紀錄新 → 取代', async () => {
    service.saveTrades([trade('1111')]);
    await load('2026-12-22T10:40:00.000Z', '2330');
    expect(codes()).toEqual(['2330']);
  });

  it('手動回測比較新 → 保留手動的結果', async () => {
    service.saveTrades([trade('1111')]);
    service.markTradesTime('2026-12-22T12:00:00.000Z');
    await load('2026-12-22T10:40:00.000Z', '2330');
    expect(codes()).toEqual(['1111']);
  });

  it('整批換掉紀錄時，入選日新的排前面並存起來', () => {
    const old = { code: '2330', signalDate: '2026/11/01' } as TradeRecord;
    expect(service.replaceTrades([old, trade('2454'), trade('1101')]).map((t) => t.code)).toEqual(['1101', '2454', '2330']);
    expect(codes()).toEqual(['1101', '2454', '2330']);
  });

  it('沒有每日結果 → 回傳 null，紀錄不變', async () => {
    service.saveTrades([trade('1111')]);
    const result = service.loadDailyTrades();
    http.expectOne('data/triple-trades.json').flush('', { status: 404, statusText: 'Not Found' });
    expect(await result).toBeNull();
    expect(codes()).toEqual(['1111']);
  });
});
