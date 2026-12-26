import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { StrategyGuideComponent } from './strategy-guide.component';

describe('StrategyGuideComponent', () => {
  it('作多寫出規則與做法；作空提醒不建議照做', () => {
    TestBed.configureTestingModule({ imports: [StrategyGuideComponent], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(StrategyGuideComponent);
    fixture.componentRef.setInput('side', 'LONG');
    fixture.componentRef.setInput('averagePercent', 6.4);
    fixture.detectChanges();
    const text = () => (fixture.nativeElement as HTMLElement).textContent!;
    expect(text()).toContain('收盤離近一年最高的收盤價 5% 以內');
    expect(text()).toContain('回落 15%');
    expect(text()).toContain('最多 12 檔');
    expect(text()).toContain('選股清單不含任何 ETF');
    expect(text()).toContain('看上下影線');

    fixture.componentRef.setInput('side', 'SHORT');
    fixture.componentRef.setInput('averagePercent', -0.7);
    fixture.detectChanges();
    expect(text()).toContain('不建議照著放空');
    expect(text()).toContain('-0.7%');
  });
});
