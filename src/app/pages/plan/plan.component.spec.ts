import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { PlanComponent } from './plan.component';
import type { PlanCandidate, PlanData, PlanHolding } from '../../models/plan.model';

const holding = (name: string, exitReason: PlanHolding['exitReason']): PlanHolding => ({
  code: '1000', name, entryDate: '2026/01/02', entryPrice: 100, lastPrice: 88, returnPercent: -12.7, weightPercent: 8,
  highPrice: 104, stopPrice: 90, stopBasis: 'STOP', stopReturnPercent: -10.9, exitReason,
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
    expect(text).toContain('開盤買進要買的2000參考價50，投入總資金的8.3%');
    expect(text).not.toContain('開盤買進排隊的');
    expect(text).toContain('不買大賺的剩+20.0%');
  });

  it('大盤在季線下：提醒先不買，沒有要賣的就不用動作', () => {
    const text = render({ ...plan, market: { ...plan.market, isUp: false }, holdings: [], candidates: [candidate('2000', '候選', 'WAIT')] });
    expect(text).toContain('先不買新股');
    expect(text).toContain('不用動作');
  });

  it('說明建議資金怎麼算，並用排名第一的股票示範', () => {
    const first = (volatility: number, weightPercent: number) =>
      render({ ...plan, candidates: [{ ...candidate('2000', '示範股', 'BUY'), volatility, weightPercent }] });
    const text = first(4, 6.3);
    expect(text).toContain('一份＝總資金÷12檔＝8.3%');
    expect(text).toContain('最少0.4份（3.3%），最多1.5份（12.5%）');
    expect(text).toContain('例如示範股：3÷4＝0.75份，所以是總資金的6.3%');
    TestBed.resetTestingModule();
    expect(first(1.5, 12.5)).toContain('3÷1.5＝2.00份，超過上限，改成1.5份，所以是總資金的12.5%');
    TestBed.resetTestingModule();
    expect(first(10, 3.3)).toContain('3÷10＝0.30份，低於下限，改成0.4份，所以是總資金的3.3%');
  });

  it('模擬持股列出三個價格區間要做的事，並標出現在在哪一格', () => {
    const profit: PlanHolding = { ...holding('賺錢的', null), code: '1001', lastPrice: 220, highPrice: 220, stopPrice: 187, stopBasis: 'TRAILING', stopReturnPercent: 85.3 };
    const small: PlanHolding = { ...holding('剛買的', null), code: '1002', lastPrice: 100 };
    const paid: PlanHolding = { ...small, code: '1003', name: '配過息的', stopPrice: 85 };
    const text = render({ ...plan, holdings: [holding('要賣的', 'STOP'), profit, small, paid] });
    expect(text).toContain('收盤跌破90隔天開盤賣·停損約-11%現在在這裡，下個交易日就賣');
    expect(text).toContain('收盤跌破187隔天開盤賣·停利約+85%＝最高收盤價220×0.85187～220續抱，不用動作現在在這裡，離出場價還有15%');
    expect(text).toContain('收盤超過220（創新高）續抱，出場價提高');
    expect(text).toContain('＝買進價100×0.990～104');
    expect(text).toContain('＝買進價100×0.9，已扣掉配息85～104');
  });

  it('資料格式不對時顯示讀不到', () => {
    expect(render({})).toContain('讀不到操作單資料');
  });
});
