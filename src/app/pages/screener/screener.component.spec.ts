import { TestBed } from '@angular/core/testing';
import { ScreenerComponent } from './screener.component';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import type { TradeRecord } from '../../models/backtest.model';
import type { StrategyCompareData } from '../../models/portfolio.model';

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

  it('要動作的寫出是哪一天；用即時股價重算過的不寫日期', () => {
    const app = TestBed.createComponent(ScreenerComponent).componentInstance;
    const trade = { code: '2330', name: '台積電', side: 'LONG', signalDate: '2026/12/24' } as TradeRecord;
    app.trades.set([{ ...trade, status: 'PENDING' }, { ...trade, status: 'EXITING' }]);
    const titles = () => app.tradeGroups().map((g) => g.title);
    app.dailyDataDate.set('2026/12/24');
    expect(titles()).toEqual(['準備出場：下個交易日 12/28（一）開盤賣出，入選日新的在上面', '待進場：下個交易日 12/28（一）收盤買進，由上往下優先']);
    app.tradesRecalculatedAt.set('12/28 14:00');
    expect(titles()[0]).toBe('準備出場：下個交易日開盤賣出，入選日新的在上面');
  });

  it('沒有要買、要賣的時候也會說；作空沒有「準備出場」', () => {
    const app = TestBed.createComponent(ScreenerComponent).componentInstance;
    const trade = { code: '2330', name: '台積電', side: 'LONG', signalDate: '2026/12/24' } as TradeRecord;
    app.dailyDataDate.set('2026/12/24');
    expect(app.idleNote()).toBe(''); // 還沒有紀錄
    app.trades.set([{ ...trade, status: 'OPEN' }, { ...trade, side: 'SHORT', status: 'OPEN' }]);
    expect(app.idleNote()).toBe('下個交易日 12/28（一）：沒有要買的（待進場），沒有要賣的（準備出場）');
    app.trades.set([{ ...trade, status: 'PENDING' }]);
    expect(app.idleNote()).toBe('下個交易日 12/28（一）：沒有要賣的（準備出場）');
    app.trades.set([{ ...trade, status: 'PENDING' }, { ...trade, status: 'EXITING' }]);
    expect(app.idleNote()).toBe('');
    app.trades.set([{ ...trade, side: 'SHORT', status: 'OPEN' }]);
    app.setTradeSide('SHORT');
    expect(app.idleNote()).toBe('下個交易日 12/28（一）：沒有要放空的（待進場）');
  });

  it('作多的成績卡先寫長期的「以後大概」，再寫近幾年的模擬；作空沒有這張卡', () => {
    const app = TestBed.createComponent(ScreenerComponent).componentInstance;
    const result = { averagePercent: 1, annualRange: null, monthly: [10, -5], maxDrawdownPercent: -5 };
    app.strategyCompare.set({ months: ['2022-01', '2022-02'], market: [1, -2], slots: 12, runs: 1, skipPercent: 15, strategies: [{ key: 'triple', results: { LONG: result, SHORT: result } }] } as unknown as StrategyCompareData);
    const card = app.simulatedScore()!;
    expect([card.from, card.to, card.score.drawdown, card.score.marketDrawdown]).toEqual(['2022/01', '2022/02', '-5.0%', '-2.0%']);
    expect([app.expected.score.annual, app.expected.score.marketAnnual]).toEqual(['+15%', '+13.1%']);
    app.setTradeSide('SHORT');
    expect(app.simulatedScore()).toBeNull();
  });
});
