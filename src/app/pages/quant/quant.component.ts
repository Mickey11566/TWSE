import { Component, computed, inject, linkedSignal, ChangeDetectionStrategy } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, RouterLinkActive } from '@angular/router';
import { catchError, forkJoin, map, Observable, of, startWith, switchMap } from 'rxjs';
import { updateChips } from '../../@service/chip-label';
import { clarifyReport, reportDate } from '../../@service/clarify-report';
import { InstitutionalService } from '../../@service/institutional.service';
import { removeBaseline } from '../../@service/remove-baseline';
import { ReportService } from '../../@service/report.service';
import { StockInfoService } from '../../@service/stock-info.service';
import { BackToTopComponent } from '../../shared/back-to-top.component';
import { PageHeaderComponent } from '../../shared/page-header.component';
import { ReportSectionComponent } from '../../shared/report-section.component';
import { StaleNoteComponent } from '../../shared/stale-note.component';
import { LongTermNoteComponent } from './long-term-note.component';
import { SignalCompareComponent } from './signal-compare.component';
import type { StrategyCard, ViewState } from '../../models/quant.model';
import type { Report, ReportStat } from '../../models/report.model';
import type { StockInfo } from '../../models/stock-info.model';

/** 報表放在 public/quant，由 wocker 專案每日同步。相對路徑：WordPress 子目錄也找得到 */
const BASE = 'quant/';

const TABS = [
  { key: 'overview', label: '策略總覽', file: 'index.html' },
  // 對照頁沒有自己的報表，借用 SURGE PRO 的執行單（四個策略的選股訊號相同）
  { key: 'compare', label: '訊號對照', file: 'report_surge_pro.html' },
  { key: 'surge-pro', label: 'SURGE PRO', file: 'report_surge_pro.html' },
  { key: 'surge', label: 'SURGE', file: 'report_surge.html' },
  { key: 'guard', label: 'GUARD', file: 'report_guard.html' },
  { key: 'paper-surge-pro', label: '模擬 SURGE PRO', file: 'paper_trading.html' },
  { key: 'paper-guard', label: '模擬 GUARD', file: 'paper_trading_guard.html' },
];

/** 總覽卡片要顯示的指標 */
const CARD_STATS = ['年化報酬率', '最大回撤', 'Sharpe Ratio'];

@Component({
  selector: 'app-quant',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, BackToTopComponent, LongTermNoteComponent, PageHeaderComponent, ReportSectionComponent, SignalCompareComponent, StaleNoteComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './quant.component.html',
})
export class QuantComponent {
  private readonly reports = inject(ReportService);
  private readonly institutional = inject(InstitutionalService);

  readonly tabs = TABS;
  readonly base = BASE;
  readonly stocks = toSignal(inject(StockInfoService).stocks$, {
    initialValue: new Map<string, StockInfo>(),
  });

  readonly state = toSignal(
    inject(ActivatedRoute).paramMap.pipe(
      map((params) => params.get('report') ?? 'overview'),
      switchMap((key) => this.load(key)),
    ),
    { initialValue: { status: 'loading', key: 'overview', cards: [] } as ViewState },
  );

  /** 報表日期；載入新報表時先沿用上一個，畫面才不會閃動 */
  readonly date = linkedSignal<string | undefined, string>({
    source: () => this.state().date,
    computation: (date, previous) => date ?? previous?.value ?? '',
  });

  /** 報表自己的免責與方法論說明；總覽頁的是舊凍結數字說明，不用 */
  readonly footer = computed(() => {
    const { key, report } = this.state();
    return key === 'overview' || key === 'compare' ? '' : (report?.footer.map((r) => r.text).join('').trim() ?? '');
  });

  /** 「法人籌碼排行（外資／投信…）」→「法人籌碼排行」 */
  shortTitle(title: string): string {
    return title.split(/[（(]/)[0].trim();
  }

  jumpTo(index: number): void {
    document.getElementById(`section-${index}`)?.scrollIntoView({ behavior: 'smooth' });
  }

  private load(key: string): Observable<ViewState> {
    const tab = TABS.find((t) => t.key === key) ?? TABS[0];
    return this.reports.load(BASE + tab.file).pipe(
      map((report) => clarifyReport(removeBaseline(report))),
      switchMap((report) =>
        this.loadCards(report).pipe(
          map((cards): ViewState => ({
            status: 'ok',
            key: tab.key,
            report,
            cards,
            // 總覽頁自己沒有日期，用卡片報表的
            date: reportDate(report) || cards.find((c) => c.date)?.date,
          })),
        ),
      ),
      // 先顯示報表，抓到最新的籌碼再換上去
      switchMap((state) =>
        this.institutional.chips$.pipe(
          map((chips) => ({ ...state, report: state.report && updateChips(state.report, chips) })),
          startWith(state),
        ),
      ),
      startWith<ViewState>({ status: 'loading', key: tab.key, cards: [] }),
      catchError(() => of<ViewState>({ status: 'error', key: tab.key, cards: [] })),
    );
  }

  /** 總覽卡片：說明取自 index.html，數字取自各策略當日報表（index.html 的是舊的凍結數字） */
  private loadCards(report: Report): Observable<StrategyCard[]> {
    const cards = report.cards.flatMap((card) => {
      const tab = TABS.find((t) => t.file === card.href && t.key !== 'compare');
      return tab ? [{ key: tab.key, file: tab.file, tag: card.tag, desc: card.desc }] : [];
    });
    if (!cards.length) return of([]);
    return forkJoin(
      cards.map(({ file, ...card }) =>
        file.startsWith('report_')
          ? this.reports.load(BASE + file).pipe(
              map((r) => ({ ...card, stats: pickStats(r), date: reportDate(r) })),
              catchError(() => of({ ...card, stats: [], date: '' })),
            )
          : of({ ...card, stats: [], date: '' }),
      ),
    );
  }
}

function pickStats(report: Report): ReportStat[] {
  const all = report.sections.flatMap((s) => s.blocks.flatMap((b) => (b.kind === 'stats' ? b.items : [])));
  return CARD_STATS.flatMap((label) => all.find((s) => s.label === label) ?? []);
}
