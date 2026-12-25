import { TestBed } from '@angular/core/testing';
import { ScreenerComponent } from './screener.component';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import type { TradeRecord } from '../../models/backtest.model';

describe('ScreenerComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ScreenerComponent],
      providers: [provideHttpClient(withXhr()), provideRouter([])]
    }).compileComponents();
  });

  it('should create the screener page', () => {
    const fixture = TestBed.createComponent(ScreenerComponent);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('每日更新沒跟上時提醒；剛用即時股價重算過就不提醒', () => {
    const app = TestBed.createComponent(ScreenerComponent).componentInstance;
    expect(app.staleNote()).toBe('');
    app.dailyDataDate.set('2020/01/02');
    expect(app.staleNote()).toContain('資料只到 2020/01/02');
    app.tradesRecalculatedAt.set('12/24 10:00');
    expect(app.staleNote()).toBe('');
  });

  it('要動作的寫出是哪一天；用即時股價重算過的不寫日期', () => {
    const app = TestBed.createComponent(ScreenerComponent).componentInstance;
    const trade = { code: '2330', name: '台積電', side: 'LONG', signalDate: '2026/12/24' } as TradeRecord;
    app.trades.set([{ ...trade, status: 'PENDING' }, { ...trade, status: 'EXITING' }]);
    const titles = () => app.tradeGroups().map((g) => g.title);
    app.dailyDataDate.set('2026/12/24');
    expect(titles()).toEqual(['準備出場：下個交易日 12/28（一）開盤賣出', '待進場：下個交易日 12/28（一）收盤買進，由上往下優先']);
    app.tradesRecalculatedAt.set('12/28 14:00');
    expect(titles()[0]).toBe('準備出場：下個交易日開盤賣出');
  });
});
