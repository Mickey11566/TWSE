import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { PlanComponent } from './plan.component';
import type { PlanCandidate, PlanData, PlanHolding } from '../../models/plan.model';

const holding = (name: string, exitReason: PlanHolding['exitReason']): PlanHolding => ({
  code: '1000', name, entryDate: '2026/01/02', entryPrice: 100, lastPrice: 88, returnPercent: -12.7, weightPercent: 8, stopPrice: 90, exitReason,
});
const candidate = (code: string, name: string, action: PlanCandidate['action']): PlanCandidate => ({
  code, name, lastPrice: 50, volatility: 3, averageAmount: 50_000_000, weightPercent: 8.3, action,
});
const plan: PlanData = {
  generatedAt: '2026-01-05T10:00:00Z',
  dataDate: '2026/01/05',
  startDate: '2021/01/04',
  market: { close: 100, average: 90, isUp: true },
  cashPercent: 40,
  holdings: [holding('要賣的', 'STOP')],
  candidates: [candidate('2000', '要買的', 'BUY'), candidate('3000', '排隊的', 'WAIT')],
  closed: [],
  stats: {
    annualPercent: 30, totalPercent: 270, maxDrawdownPercent: -17, annualRange: [25, 35], winRate: 48, averageWinPercent: 50, averageLossPercent: -10,
    best: { code: '4000', name: '大賺的', returnPercent: 900, annualWithout: 20 },
  },
  marketStats: { annualPercent: 20, totalPercent: 150, maxDrawdownPercent: -34 },
};

describe('PlanComponent', () => {
  /** 回傳畫面文字，去掉空白方便比對 */
  function render(body: unknown): string {
    TestBed.configureTestingModule({
      imports: [PlanComponent],
      providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(PlanComponent);
    TestBed.inject(HttpTestingController).expectOne('data/plan.json').flush(body as object);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, '');
  }

  it('列出下個交易日要賣、要買的，並提醒近 5 年成績靠哪一檔', () => {
    const text = render(plan);
    expect(text).toContain('可以買新股');
    expect(text).toContain('開盤賣出要賣的');
    expect(text).toContain('開盤買進要買的');
    expect(text).not.toContain('開盤買進排隊的');
    expect(text).toContain('不買大賺的剩+20.0%');
  });

  it('大盤在季線下：提醒先不買，沒有要賣的就不用動作', () => {
    const text = render({ ...plan, market: { ...plan.market, isUp: false }, holdings: [], candidates: [candidate('2000', '候選', 'WAIT')] });
    expect(text).toContain('先不買新股');
    expect(text).toContain('不用動作');
  });

  it('資料格式不對時顯示讀不到', () => {
    expect(render({})).toContain('讀不到操作單資料');
  });
});
