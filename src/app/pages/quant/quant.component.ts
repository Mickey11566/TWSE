import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, linkedSignal, ChangeDetectionStrategy } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, RouterLinkActive } from '@angular/router';
import { catchError, combineLatest, EMPTY, forkJoin, map, Observable, of, shareReplay, startWith, switchMap } from 'rxjs';
import { arrangeReport } from '../../@service/arrange-report';
import { updateChips } from '../../@service/chip-label';
import { clarifyReport, reportDate } from '../../@service/clarify-report';
import { InstitutionalService } from '../../@service/institutional.service';
import { removeBaseline } from '../../@service/remove-baseline';
import { ReportService } from '../../@service/report.service';
import { StockInfoService } from '../../@service/stock-info.service';
import { addMarket, marketYears, scoreOf } from '../../@service/strategy-score';
import { BackToTopComponent } from '../../shared/back-to-top.component';
import { PageHeaderComponent } from '../../shared/page-header.component';
import { ReportSectionComponent } from '../../shared/report-section.component';
import { StaleNoteComponent } from '../../shared/stale-note.component';
import { SignalCompareComponent } from './signal-compare.component';
import { OVERVIEW_NOTE, PAST_MARKET_YEARS, SWING } from './strategies';
import { StrategyCardsComponent } from './strategy-cards.component';
import { StrategyScoreComponent } from './strategy-score.component';
import type { PlanData } from '../../models/plan.model';
import type { StrategyCard, StrategyKey, ViewState } from '../../models/quant.model';
import type { Report } from '../../models/report.model';
import type { StockInfo } from '../../models/stock-info.model';

/** 報表放在 public/quant，由 wocker 專案每日同步。相對路徑：WordPress 子目錄也找得到 */
const BASE = 'quant/';

const STRATEGY_FILES: Record<StrategyKey, string> = {
  'surge-pro': 'report_surge_pro.html',
  surge: 'report_surge.html',
  guard: 'report_guard.html',
};

interface Tab {
  key: string;
  label: string;
  file: string;
  strategy?: StrategyKey; // 這一頁是哪個策略；總覽、對照頁沒有
}

const TABS: Tab[] = [
  { key: 'overview', label: '策略總覽', file: 'index.html' },
  // 對照頁沒有自己的報表，借用 SURGE PRO 的執行單（四個策略的選股訊號相同）
  { key: 'compare', label: '訊號對照', file: STRATEGY_FILES['surge-pro'] },
  { key: 'surge-pro', label: 'SURGE PRO', file: STRATEGY_FILES['surge-pro'], strategy: 'surge-pro' },
  { key: 'surge', label: 'SURGE', file: STRATEGY_FILES.surge, strategy: 'surge' },
  { key: 'guard', label: 'GUARD', file: STRATEGY_FILES.guard, strategy: 'guard' },
  { key: 'paper-surge-pro', label: '模擬 SURGE PRO', file: 'paper_trading.html', strategy: 'surge-pro' },
  { key: 'paper-guard', label: '模擬 GUARD', file: 'paper_trading_guard.html', strategy: 'guard' },
];

@Component({
  selector: 'app-quant',
  standalone: true,
  imports: [
    RouterLink, RouterLinkActive, BackToTopComponent, PageHeaderComponent, ReportSectionComponent, SignalCompareComponent, StaleNoteComponent, StrategyCardsComponent, StrategyScoreComponent,
  ],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './quant.component.html',
})
export class QuantComponent {
  private readonly reports = inject(ReportService);
  private readonly institutional = inject(InstitutionalService);
  /** 操作單的資料：每年的 0050 報酬、現在的均線。先給 null，報表不用等它；讀不到就一直是 null，換一頁會再試 */
  private readonly plan$ = inject(HttpClient)
    .get<PlanData>('data/plan.json')
    .pipe(
      shareReplay(1), // 成功才會留著；失敗的不留
      startWith(null),
      catchError(() => EMPTY),
    );

  readonly tabs = TABS;
  readonly base = BASE;
  readonly overviewNote = OVERVIEW_NOTE;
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

  jumpTo(id: string): void {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  }

  private load(key: string): Observable<ViewState> {
    const tab = TABS.find((t) => t.key === key) ?? TABS[0];
    return this.loadPage(tab).pipe(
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

  private loadPage(tab: Tab): Observable<ViewState> {
    const report$ = this.loadReport(tab.file).pipe(shareReplay(1));
    if (tab.strategy) return this.loadStrategy(tab, tab.strategy, report$);
    const cards$ = tab.key === 'overview' ? report$.pipe(switchMap((report) => this.loadCards(report))) : of([]);
    return forkJoin([report$, cards$]).pipe(
      // 總覽頁自己沒有日期，用卡片報表的
      map(([report, cards]): ViewState => ({ status: 'ok', key: tab.key, report: clarifyReport(report), cards, date: reportDate(report) || cards.find((c) => c.date)?.date })),
    );
  }

  /** 策略頁：段落順序都一樣；模擬頁沒有的成績、每月報酬、模擬持股，從同一個策略的報表拿 */
  private loadStrategy({ key, file }: Tab, strategy: StrategyKey, report$: Observable<Report>): Observable<ViewState> {
    const source = STRATEGY_FILES[strategy];
    const source$ = source === file ? report$ : this.loadReport(source).pipe(catchError(() => of(undefined)));
    return combineLatest([forkJoin([report$, source$]), this.plan$]).pipe(
      map(([[report, source], plan]): ViewState => ({
        status: 'ok',
        key,
        report: addMarket(clarifyReport(arrangeReport(report, source), source, plan), marketYears(PAST_MARKET_YEARS, plan?.months ?? [])),
        score: source ? scoreOf(source, strategy) : null,
        cards: [],
        date: reportDate(report),
      })),
    );
  }

  private loadReport(file: string): Observable<Report> {
    return this.reports.load(BASE + file).pipe(map(removeBaseline));
  }

  /** 總覽卡片：說明取自 index.html，數字取自各策略當日報表（index.html 的是舊的凍結數字） */
  private loadCards(report: Report): Observable<StrategyCard[]> {
    const read = (strategy: StrategyKey) =>
      this.loadReport(STRATEGY_FILES[strategy]).pipe(
        map((r) => ({ score: scoreOf(r, strategy), date: reportDate(r) })),
        catchError(() => of({ score: null, date: '' })),
      );
    const keys = Object.keys(SWING) as StrategyKey[];
    return forkJoin(keys.map(read)).pipe(
      map((results) =>
        report.cards.flatMap(({ href, tag, desc }) => {
          const tab = TABS.find((t) => t.file === href && t.strategy);
          // 「最穩健」和它自己的成績不符（2008～2026 年三個裡回撤最大），改寫它真的做的事
          return tab ? [{ key: tab.key, tag: tag.replace(/^Paper · /, '模擬 ').replace('最穩健', '較分散、不加碼'), desc: desc.replace('最穩健·', ''), ...results[keys.indexOf(tab.strategy!)] }] : [];
        }),
      ),
    );
  }
}
