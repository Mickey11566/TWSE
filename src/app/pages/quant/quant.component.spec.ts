import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { EMPTY, of, throwError } from 'rxjs';
import { QuantComponent } from './quant.component';
import { InstitutionalService } from '../../@service/institutional.service';
import { parseReport } from '../../@service/report-parser';
import { ReportService } from '../../@service/report.service';
import { StockInfoService } from '../../@service/stock-info.service';

const stat = (label: string, value: string) => `<div class="stat-card"><div class="label">${label}</div><div class="value">${value}</div></div>`;
const REPORT = `<div class="container"><p>報表日期: 2026-12-24</p>
  <h2>績效總覽</h2><div class="stats">${stat('年化報酬率', '+46.0%')}${stat('最大回撤', '-26.0%')}</div>
  <h2>資金曲線 vs Benchmark</h2><div class="stats">${stat('0050 年化報酬', '+25.6%')}${stat('0050 最大回撤', '-33.8%')}</div>
  <h2>月度報酬熱圖</h2><table><tr><th>月份</th><th>月報酬</th></tr><tr><td>2019-04</td><td>-7.0%</td></tr></table></div>`;
const PAPER = '<div class="container"><p>報表日期: 2026-12-24</p><h2>策略摘要（全期）</h2><table><tr><th>策略</th><th>年化</th></tr><tr><td>GUARD</td><td>+36.7%</td></tr></table></div>';
const INDEX = `<div class="container"><a class="card" href="report_surge_pro.html"><div class="tag">SURGE PRO · 追最高報酬</div><div class="desc">說明一</div></a>
  <a class="card" href="paper_trading_guard.html"><div class="tag">Paper · GUARD</div><div class="desc">說明二</div></a><h2>選哪個策略？</h2><p>內容</p></div>`;

type Requests = ReturnType<HttpTestingController['match']>;
const answer = (requests: Requests) => requests.forEach((r) => r.flush({ months: [{ month: '2021/12', equity: 1, market: 1 }] }));

/** 打開某個分頁，回傳去掉空白的畫面文字；onPlan 決定操作單的資料怎麼回 */
function render(report: string, canLoad = true, onPlan: (requests: Requests) => void = answer): string {
  const load = (url: string) => {
    if (url.includes('index')) return of(parseReport(INDEX));
    if (url.includes('paper')) return of(parseReport(PAPER));
    return canLoad ? of(parseReport(REPORT)) : throwError(() => new Error('讀不到'));
  };
  TestBed.configureTestingModule({
    imports: [QuantComponent],
    providers: [
      provideRouter([]), provideHttpClient(withXhr()), provideHttpClientTesting(),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ report })) } },
      { provide: ReportService, useValue: { load } },
      { provide: InstitutionalService, useValue: { chips$: EMPTY } },
      { provide: StockInfoService, useValue: { stocks$: of(new Map()) } },
    ],
  });
  const fixture = TestBed.createComponent(QuantComponent);
  onPlan(TestBed.inject(HttpTestingController).match('data/plan.json'));
  fixture.detectChanges();
  return (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, '');
}

describe('QuantComponent', () => {
  for (const tab of ['surge-pro', 'surge', 'guard', 'paper-surge-pro', 'paper-guard']) {
    it(`${tab}：最上面都是同一張成績卡，接著是每月報酬`, () => {
      const text = render(tab);
      expect(text).toContain('以後大概2008～2026年估的2019/04起模擬近幾年的回測平均年化報酬');
      expect(text).toContain('同期0050+13.1%+25.6%');
      const order = ['成績：要估計以後', '年全年0050', tab.startsWith('paper') ? '策略摘要（全期）策略年化報酬率' : '績效總覽年化報酬率'].map((word) => text.indexOf(word));
      expect(order.every((at, i) => at > 0 && at > (order[i - 1] ?? 0))).toBeTrue();
      expect(text).toContain('2019-7.0%+20.5%');
    });
  }

  it('操作單的資料還沒回來、或讀不到時，報表照樣顯示，0050 先列固定的那幾年', () => {
    const texts = [render('guard', true, () => {})];
    TestBed.resetTestingModule();
    texts.push(render('guard', true, (requests) => requests.forEach((r) => r.error(new ProgressEvent('error')))));
    for (const text of texts) {
      expect(text).toContain('成績：要估計以後');
      expect(text).toContain('2019-7.0%+20.5%');
    }
  });

  it('模擬頁讀不到策略報表時，照樣顯示自己有的', () => {
    const text = render('paper-guard', false);
    expect(text).toContain('策略摘要（全期）');
    expect(text).not.toContain('成績：要估計以後');
  });

  it('總覽：每張卡片都有以後大概和近幾年模擬，最後一張是 0050', () => {
    const text = render('overview');
    expect(text).toContain('SURGEPRO·追最高報酬說明一以後大概2019/04起模擬年化報酬+2.3%+46.0%最大回撤-70%-26.0%');
    expect(text).toContain('模擬GUARD說明二以後大概2019/04起模擬年化報酬');
    expect(text).toContain('年化報酬+13.1%+25.6%最大回撤-52%-33.8%');
  });
});
