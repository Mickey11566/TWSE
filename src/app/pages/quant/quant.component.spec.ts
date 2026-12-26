import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { EMPTY, of } from 'rxjs';
import { QuantComponent } from './quant.component';
import { InstitutionalService } from '../../@service/institutional.service';
import { parseReport } from '../../@service/report-parser';
import { ReportService } from '../../@service/report.service';
import { StockInfoService } from '../../@service/stock-info.service';

const REPORT = `<div class="container"><p>報表日期: 2026-12-24</p><h2>績效總覽</h2>
  <div class="stats"><div class="stat-card"><div class="label">年化報酬率</div><div class="value">+46.0%</div></div></div></div>`;

/** 打開某個分頁，回傳去掉空白的畫面文字 */
function render(report: string): string {
  TestBed.configureTestingModule({
    imports: [QuantComponent],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ report })) } },
      { provide: ReportService, useValue: { load: () => of(parseReport(REPORT)) } },
      { provide: InstitutionalService, useValue: { chips$: EMPTY } },
      { provide: StockInfoService, useValue: { stocks$: of(new Map()) } },
    ],
  });
  const fixture = TestBed.createComponent(QuantComponent);
  fixture.detectChanges();
  return (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, '');
}

describe('QuantComponent', () => {
  it('SURGE PRO 頁先寫長期成績，再列報表的年化', () => {
    const text = render('surge-pro');
    expect(text).toContain('長期成績：2008～2026年，年化輸給0050');
    expect(text).toContain('每年重挑當時成交額大的股票+2.3%-70%');
    expect(text.indexOf('長期成績')).toBeLessThan(text.indexOf('+46.0%'));
  });

  it('沒有試算過長期成績的策略，不顯示', () => {
    const text = render('guard');
    expect(text).toContain('+46.0%');
    expect(text).not.toContain('長期成績');
  });
});
