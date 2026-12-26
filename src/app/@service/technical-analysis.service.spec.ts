import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, TestRequest } from '@angular/common/http/testing';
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

  const fail = () => {
    http.match((r) => r.url.startsWith('data/')).forEach((r) => r.flush({ days: [] }));
    http.expectOne((r) => r.url.includes('/2330.TW?')).flush('', { status: 502, statusText: 'Bad Gateway' });
  };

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

/** 40 天的股價，從 2026/10/01 到 11/09 */
const chart = () => {
  const days = Array.from({ length: 40 }, (_, i) => i);
  const closes = days.map((i) => 100 + i);
  return {
    chart: { result: [{
      timestamp: days.map((i) => Date.UTC(2026, 9, 1 + i, 1) / 1000),
      indicators: { quote: [{ close: closes, volume: days.map(() => 1000) }], adjclose: [{ adjclose: [...closes] }] },
    }] },
  };
};

/** 官方收盤價讀到了，但沒有這檔 */
const NO_CLOSES = { days: ['2026/11/09'], closes: {} };
/** 官方清單讀到了，但裡面沒有任何除權息 */
const NO_ACTIONS = { through: { TWSE: '2026/11/09', TPEX: '2026/11/09' }, cash: {}, rights: {}, resized: {}, upcoming: {} };

describe('TechnicalAnalysisService - 收盤前後的股價', () => {
  afterEach(() => jasmine.clock().uninstall());

  it('收盤前抓的，收盤後不會繼續用，會重抓一次', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const service = TestBed.inject(TechnicalAnalysisService);
    const loadAt = (time: string) => {
      jasmine.clock().mockDate(new Date(`2026-11-09T${time}:00+08:00`));
      const history = service.getStockHistory('2330');
      const requests = http.match((r) => r.url.includes('/2330.TW?'));
      requests.forEach((r) => r.flush(chart()));
      http.match('data/closed-days.json').forEach((r) => r.flush({ days: [] }));
      http.match('data/actions.json').forEach((r) => r.flush(NO_ACTIONS));
      http.match('data/closes-0.json').forEach((r) => r.flush(NO_CLOSES));
      return { history, count: requests.length };
    };
    jasmine.clock().install();
    const before = loadAt('13:55');
    expect((await before.history)!.isUnfinished).toBeTrue();
    expect(loadAt('13:59').count).toBe(0); // 10 分鐘內用快取
    const after = loadAt('14:01');
    expect(after.count).toBe(1);
    expect((await after.history)!.isUnfinished).toBeFalse();
  });
});

describe('TechnicalAnalysisService - 部署時算好的檔案', () => {
  const load = async (reply: (r: TestRequest) => void, actions: object = {}, closes: object = NO_CLOSES) => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const result = TestBed.inject(TechnicalAnalysisService).getStockHistory('2330');
    http.expectOne((r) => r.url.includes('/2330.TW?')).flush(chart());
    http.expectOne('data/actions.json').flush(actions);
    http.expectOne('data/closes-0.json').flush(closes); // 依代號最後一碼分檔
    reply(http.expectOne('data/closed-days.json'));
    return (await result)!;
  };
  const dates = async (reply: (r: TestRequest) => void) => (await load(reply)).fullDates;

  it('部署時找到的休市日不算交易日', async () => {
    const list = await dates((r) => r.flush({ days: ['2026/10/23'] }));
    expect(list.length).toBe(39);
    expect(list).not.toContain('2026/10/23');
  });

  it('清單讀不到時照 Yahoo 的', async () => {
    expect((await dates((r) => r.flush('', { status: 404, statusText: 'Not Found' }))).length).toBe(40);
  });

  it('官方除權息：Yahoo 漏掉的補上，並附上股數變過的日子和下一次除權息', async () => {
    const history = await load((r) => r.flush({ days: [] }), {
      through: { TWSE: '2026/11/09', TPEX: '2026/11/09' },
      cash: { '2026/10/20': { 2330: 0.95 } },
      rights: { '2026/10/06': { 2330: [104, 105, 103] } },
      resized: {},
      upcoming: { '2026/11/20': ['2330'] },
    });
    const day = history.fullDates.indexOf('2026/10/20');
    expect(history.adjusts[day - 1]).toBeCloseTo(0.95, 6);
    expect(history.closes[0]).toBeCloseTo((100 * 103) / 104, 6); // 配股以前的股價跟著換算
    expect(history.adjusts[day]).toBe(1);
    expect(history.actions).toEqual({ shareChanges: ['2026/10/06'], next: '2026/11/20' });
    expect(history.isUnverified).toBeFalse();
  });

  it('官方收盤價：Yahoo 寫錯的那天換成官方的', async () => {
    const days = ['2026/11/05', '2026/11/06', '2026/11/07', '2026/11/08', '2026/11/09'];
    const { closes } = await load((r) => r.flush({ days: [] }), NO_ACTIONS, { days, closes: { 2330: [135, 136, 137, 137.5, 139] } });
    expect(closes.slice(-3)).toEqual([137, 137.5, 139]);
  });

  it('官方資料讀不到：標示沒有核對過，下次再抓一次', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const service = TestBed.inject(TechnicalAnalysisService);
    const isUnverified = async (reply: (r: TestRequest) => void) => {
      const result = service.getStockHistory('2330');
      http.expectOne((r) => r.url.includes('/2330.TW?')).flush(chart());
      reply(http.expectOne('data/actions.json'));
      http.match('data/closed-days.json').forEach((r) => r.flush({ days: [] })); // 第一次讀到了，不用再讀
      http.match('data/closes-0.json').forEach((r) => r.flush(NO_CLOSES));
      return (await result)!.isUnverified;
    };
    expect(await isUnverified((r) => r.flush('', { status: 500, statusText: 'Error' }))).toBeTrue();
    expect(await isUnverified((r) => r.flush(NO_ACTIONS))).toBeFalse();
  });
});

describe('TechnicalAnalysisService - 每日排程結果', () => {
  let service: TechnicalAnalysisService;
  let http: HttpTestingController;
  let saved: Record<string, string | null>;
  const KEYS = ['stockie_triple_trades_v5', 'stockie_triple_trades_time_v5'];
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
