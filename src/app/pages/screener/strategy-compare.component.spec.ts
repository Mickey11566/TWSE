import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { StrategyCompareComponent } from './strategy-compare.component';
import type { StrategyCompareData, StrategyResult } from '../../models/portfolio.model';

const result = (averagePercent: number, month: number): StrategyResult => ({
  monthly: new Array(12).fill(month),
  maxDrawdownPercent: -7.5,
  annualRange: [-1, 5],
  trades: 10,
  averagePercent,
});
const data: StrategyCompareData = {
  slots: 12,
  runs: 100,
  skipPercent: 15,
  months: Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`),
  strategies: [
    { key: 'triple', results: { LONG: result(1, 0.5), SHORT: result(-2, -1) } },
    { key: 'kd', results: { LONG: result(2, 1), SHORT: result(-3, -2) } },
  ],
  market: new Array(12).fill(2),
};

describe('StrategyCompareComponent', () => {
  it('依平均每筆排序，切換作空後改用作空成績；讀不到 SURGE PRO 仍可顯示', () => {
    TestBed.configureTestingModule({
      imports: [StrategyCompareComponent],
      providers: [provideHttpClient(withXhr()), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(StrategyCompareComponent);
    fixture.componentRef.setInput('data', data);
    fixture.componentRef.setInput('side', 'LONG');
    fixture.detectChanges();
    TestBed.inject(HttpTestingController)
      .expectOne('quant/report_surge_pro.html')
      .flush('', { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    const text = () => (fixture.nativeElement as HTMLElement).textContent!;
    expect(fixture.componentInstance.strategyRows().map((r) => r.name)).toEqual(['KD 交叉', '台股雷達']);
    expect(text()).toContain('年化較低，最大回撤較大'); // 用多次模擬的中間值，不是從 monthly 算
    expect(text()).toContain('-7.5%');
    expect(fixture.componentInstance.note()).toBe('年化 +6.2%，同期 0050 +26.8%');
    expect(text()).toContain('讀不到 SURGE PRO');

    fixture.componentRef.setInput('side', 'SHORT');
    fixture.detectChanges();
    expect(fixture.componentInstance.myRank()).toBe(1);
    expect(text()).toContain('作空全部賠錢');
  });
});
