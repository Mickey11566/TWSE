import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ScreenerComponent } from './screener.component';
import { StockInfoService } from '../../@service/stock-info.service';
import { TechnicalAnalysisService } from '../../@service/technical-analysis.service';
import { TwseService } from '../../@service/twse.service';
import type { TradeRecord } from '../../models/backtest.model';
import type { StockHistory } from '../../models/triple-signal.model';

const DAYS = 300;
const closes = Array.from({ length: DAYS }, (_, i) => 100 + Math.sin(i / 5) * 5);
const history: StockHistory = {
  closes, opens: closes, highs: closes.map((c) => c + 1), lows: closes.map((c) => c - 1), dates: closes.map(() => '12/23'), volumes: closes.map(() => 800_000), adjusts: closes.map(() => 1),
  volatility: closes.map(() => 3), fullDates: closes.map((_, i) => new Date(Date.UTC(2026, 1, 1 + i)).toISOString().slice(0, 10).replaceAll('-', '/')), startIndex: 0, latestClose: 98.5, latestChange: 1.5, latestChangePercent: 1.55, latestDate: '2026/12/23',
};
const names = new Map([['2330', '台積電', 'TWSE'], ['2603', '長榮', 'TWSE'], ['3498', '陽程', 'TPEX']].map(([code, name, market]) => [code, { code, name, market }]));
const quote = { code: '2330', name: '台積電', tradeVolume: 20_000_000, open: 98, high: 99, low: 97, close: 98.5, change: 1.5, previousClose: 97 };
const trade = { code: '2330', name: '台積電', side: 'LONG', signalDate: '2026/12/01', status: 'OPEN', entryDate: '2026/12/02', entryPrice: 97, stopPrice: 90, lastPrice: 98.5, returnPercent: 1, volatility: 3, exitReason: null, exitDate: null, exitPrice: null } as TradeRecord;

describe('ScreenerComponent - 查詢代碼', () => {
  let fixture: ComponentFixture<ScreenerComponent>;
  let app: ScreenerComponent;
  let symbols: string[];

  beforeEach(async () => {
    symbols = [];
    TestBed.configureTestingModule({
      imports: [ScreenerComponent],
      providers: [
        provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([]),
        { provide: StockInfoService, useValue: { stocks$: of(names) } },
        { provide: TwseService, useValue: { getMarketOverview: () => of(null), getAllStocks: () => of([quote]), getElectronicsCodes: () => of(new Set(['2330'])) } },
      ],
    });
    const service = TestBed.inject(TechnicalAnalysisService);
    spyOn(service, 'loadDailyTrades').and.resolveTo({ dataDate: '2026/12/23', generatedAt: '2026-12-23T11:00:00Z' } as never);
    spyOn(service, 'getStoredTrades').and.returnValue([trade]);
    // 3498 只有 .TWO 有股價，其他只有 .TW 有
    spyOn(service, 'getStockHistory').and.callFake(async (code: string, suffix = '.TW') => {
      symbols.push(code + suffix);
      return (suffix === '.TWO') === (code === '3498') ? history : null;
    });
    fixture = TestBed.createComponent(ScreenerComponent);
    app = fixture.componentInstance;
    await settle();
    symbols.length = 0;
  });

  async function settle(): Promise<void> {
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
  }
  const text = (selector: string) => (fixture.nativeElement.querySelector(selector) as HTMLElement | null)?.textContent?.replace(/\s+/g, '') ?? '';
  const click = async (label: string) => {
    [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find((b) => b.textContent!.replace(/\s+/g, '') === label)!.click();
    await settle();
  };
  async function query(keyword: string): Promise<string> {
    app.openAddDialog();
    app.newStockCode.set(keyword);
    await app.searchManualStock();
    await settle();
    return text('[role=dialog]');
  }

  it('上櫃股票查得到，說明只供查詢；看詳細圖表時不進入選紀錄', async () => {
    const dialog = await query('3498');
    expect([...new Set(symbols)]).toEqual(['3498.TWO']); // 只查上櫃的股價
    expect(dialog).toContain('陽程3498·上櫃');
    expect(dialog).toContain('上櫃股票只供查詢，不會放進入選紀錄');
    const recorded = spyOn(TestBed.inject(TechnicalAnalysisService), 'mergeTrades');
    await click('查看詳細圖表');
    const panel = text('article.sticky');
    expect(panel).toContain('陽程3498·上櫃·2026/12/23');
    expect(panel).toContain('上櫃股票沒有EPS和法人日報');
    expect(panel).toContain('三條件起漲檢查');
    expect(panel).toContain('今日800張'); // 成交量用股價歷史的最後一天
    expect(fixture.nativeElement.querySelector('article.sticky h2 a').href).toBe('https://tw.stock.yahoo.com/quote/3498.TWO');
    expect(recorded).not.toHaveBeenCalled();
  });

  it('上市但不是電子股：查得到，說明原因，基本面照樣顯示', async () => {
    expect(await query('長榮')).toContain('不是電子股，只供查詢');
    await click('查看詳細圖表');
    expect(text('article.sticky')).toContain('長榮2603·上市');
    expect(text('article.sticky')).toContain('基本面與法人籌碼');
  });

  it('雷達清單裡的電子股：和原本一樣，沒有只供查詢的說明', async () => {
    const dialog = await query('台積電');
    expect([symbols, dialog.includes('只供查詢')]).toEqual([['2330.TW'], false]);
    // 量和開高低都用股價歷史的最後一天；證交所的報價傍晚前還是昨天的
    expect([app.manualSearchResult!.volume, app.manualSearchResult!.high]).toEqual([800_000, Number((closes.at(-1)! + 1).toFixed(2))]);
  });

  it('清單裡搜尋不到時，出現查詢按鈕，按了直接查', async () => {
    app.searchKeyword.set('3498');
    await settle();
    expect(text('main')).toContain('清單只有上市電子股');
    await click('查詢「3498」');
    expect(text('[role=dialog]')).toContain('陽程3498·上櫃');
  });

  it('找不到的代號、ETF 說明原因；股票清單還沒載入時不誤標', async () => {
    expect(await query('9999')).toContain('找不到9999，請確認代號');
    expect(await query('0050')).toContain('ETF不適用');
    app.allTwseStocks = [];
    expect(await query('2330')).not.toContain('只供查詢');
  });
});
