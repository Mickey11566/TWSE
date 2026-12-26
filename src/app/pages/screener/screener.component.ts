import { CommonModule } from '@angular/common';
import { Component, computed, effect, ElementRef, OnDestroy, OnInit, signal, viewChild, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, firstValueFrom, forkJoin, of, Subscription } from 'rxjs';
import { TechnicalAnalysisService } from '../../@service/technical-analysis.service';
import { HISTORY_PERIOD, isCommonStock, YEAR_FILTER } from '../../@service/triple-signal';
import { TwseService } from '../../@service/twse.service';
import { BACKTEST_CONFIGS, isClosed, summarizeTrades } from '../../@service/backtest';
import { StockInfoService, yahooUrl } from '../../@service/stock-info.service';
import { findStock, suggestStocks } from '../../@service/stock-search';
import { nextTradingDay, shortDate } from '../../@service/trading-days';
import { byPriority, monthlyStats, PORTFOLIO_SLOTS, positionPercent, strategyStats } from '../../@service/portfolio';
import { StockMetricsService } from '../../@service/stock-metrics.service';
import { PageHeaderComponent } from '../../shared/page-header.component';
import { signed } from '../../shared/plan-text';
import { ScoreCardComponent } from '../../shared/score-card.component';
import { StaleNoteComponent } from '../../shared/stale-note.component';
import { StockLinkComponent } from '../../shared/stock-link.component';
import { StrategyCompareComponent } from './strategy-compare.component';
import { RADAR_EXPECTED, RADAR_LIQUID, StrategyGuideComponent } from './strategy-guide.component';
import type { TradeRecord, TradeSide } from '../../models/backtest.model';
import type { StrategyCompareData } from '../../models/portfolio.model';
import type { Score } from '../../models/score.model';
import type {
  ActiveTab,
  FilterType,
  PotentialSignal,
  PriceDirection,
  SelectedStockMetrics,
  TradeStatusFilter,
  TripleCheck,
} from '../../models/screener.model';
import type { StockInfo } from '../../models/stock-info.model';
import type { CumulativeEps, InstitutionalFlow } from '../../models/stock-metrics.model';
import type { ScanProgress, ScanScope, TechnicalIndicators } from '../../models/technical-analysis.model';
import type { MarketOverviewData, TwseDailyQuote } from '../../models/twse.model';

/** 上市電子股以外的只供查詢；數字是同一套規則 2008～2026 年的回測（2026/12/26 重算；上市用官方股價，上櫃用 Yahoo），改規則時要一起重算 */
const OUTSIDE_NOTES: Record<string, string> = {
  上櫃: '上櫃股票只供查詢，不會放進入選紀錄。同一套規則用在上櫃電子股比較差：年化 12%、最大回撤 31%；上市電子股是 18%、21%。',
  上市: '不是電子股，只供查詢，不會放進入選紀錄。同一套規則用在上市其他產業比較差：年化 13%、最大回撤 21%；上市電子股是 18%、21%。',
};

/** 雙金叉有沒有用：2026/12/27 用官方股價算的固定數字，三個範圍分別是上市電子 0.04%、上市其他 0.14%、上櫃 0.15%（共 65 萬次，勝過平均的只有四成） */
const GOLDEN_CROSS_NOTE = '這只是現在的狀態，不是買點：2021～2026 年每次符合就買、抱 20 天，平均只比同一天全部股票多 0.04%～0.15%。';

@Component({
  selector: 'app-screener',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, PageHeaderComponent, ScoreCardComponent, StaleNoteComponent, StockLinkComponent, StrategyCompareComponent, StrategyGuideComponent],
  templateUrl: './screener.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './screener.component.scss',
})
export class ScreenerComponent implements OnInit, OnDestroy {
  // =========================
  // 頁面工作區與篩選狀態
  // =========================
  activeTab = signal<ActiveTab>('WATCHLIST');
  filterType = signal<FilterType>('DOUBLE_GOLD');
  scanScope = signal<ScanScope>('HOT_100');
  searchKeyword = signal('');
  filterByMa5Bias = signal<boolean>(true); // 預設開啟：股價不偏離 MA5 超過 5%

  toggleMa5BiasFilter(): void {
    this.filterByMa5Bias.update((v) => !v);
  }

  // =========================
  // 市場大盤概況
  // =========================
  /** null = 還沒載入或抓不到 */
  marketOverview = signal<MarketOverviewData | null>(null);

  // =========================
  // 基本面與法人籌碼資料
  // =========================
  epsByCode = signal<Map<string, CumulativeEps>>(new Map());
  institutionalFlowByCode = signal<Map<string, InstitutionalFlow>>(new Map());
  institutionalDataDate = signal<string | null>(null);
  isLoadingEps = false;
  isLoadingInstitutional = false;

  // =========================
  // 全市場股票清單快取
  // =========================
  allTwseStocks: TwseDailyQuote[] = [];
  /** 電子相關股票代號；null 代表產業資料載入失敗，不做過濾 */
  private electronicsCodes: Set<string> | null = null;
  isLoadingTwse = false;

  // =========================
  // 觀察名單 (Watchlist)
  // =========================
  watchlist = signal<TechnicalIndicators[]>([]);
  isLoadingWatchlist = false;

  // 三條件入選紀錄與回測結果
  trades = signal<TradeRecord[]>([]);
  /** 目前看作多還是作空，統計、對照、清單都跟著換 */
  tradeSide = signal<TradeSide>('LONG');
  readonly tradeSideOptions: { key: TradeSide; label: string; hint: string }[] = [
    { key: 'LONG', label: '作多', hint: '先買後賣，股價漲才賺' },
    { key: 'SHORT', label: '作空', hint: '先融券賣出、再買回，股價跌才賺' },
  ];
  isShort = computed(() => this.tradeSide() === 'SHORT');
  sideTrades = computed(() => this.trades().filter((t) => t.side === this.tradeSide()));
  /** 今天不能融券的股票 */
  noShortCodes = signal<ReadonlySet<string>>(new Set());
  /** 目前方向的出場規則 */
  backtestConfig = computed(() => BACKTEST_CONFIGS[this.tradeSide()]);
  readonly yearFilter = YEAR_FILTER;
  /** 建議投入資金的比例 % */
  readonly positionPercent = positionPercent;
  readonly periodLabel = HISTORY_PERIOD.label;
  readonly yahooUrl = yahooUrl;
  /** 每日排程算好的結果，股價到哪一天；null = 沒有每日結果 */
  dailyDataDate = signal<string | null>(null);
  /** 三條件和其他指標策略、0050、SURGE PRO 的成績對照 */
  strategyCompare = signal<StrategyCompareData | null>(null);
  readonly portfolioSlots = PORTFOLIO_SLOTS;
  /** 照規則買、最多 12 檔的組合成績，和「策略對照」同一份資料 */
  portfolioStats = computed(() => {
    const data = this.strategyCompare();
    const mine = data?.strategies.find((s) => s.key === 'triple');
    if (!data || !mine) return null;
    return { ...strategyStats(mine.results[this.tradeSide()]), marketAnnualPercent: monthlyStats(data.market).annualPercent };
  });
  /** 作多的成績卡；作空沒有長期的數字，不用這張 */
  readonly expectedScore = RADAR_EXPECTED;
  readonly liquidScore = RADAR_LIQUID;
  readonly goldenCrossNote = GOLDEN_CROSS_NOTE;
  readonly simulatedScore = computed(() => {
    const data = this.strategyCompare();
    const mine = this.portfolioStats();
    if (!data || !mine || this.isShort()) return null;
    const market = monthlyStats(data.market);
    const text = (value: number) => `${signed(value)}${value.toFixed(1)}%`;
    const score: Score = { annual: text(mine.annualPercent), drawdown: text(mine.maxDrawdownPercent), marketAnnual: text(market.annualPercent), marketDrawdown: text(market.maxDrawdownPercent) };
    return { score, from: data.months[0].replace('-', '/'), to: data.months.at(-1)!.replace('-', '/') };
  });
  /** 目前的紀錄是手動用即時股價重算的話，記下重算時間；每日更新後會變回 null */
  tradesRecalculatedAt = signal<string | null>(null);
  /** 每組先顯示幾筆；一次畫上千列會讓網頁變慢 */
  readonly tradePageSize = 100;
  tradeLimit = signal(this.tradePageSize);
  tradeSummary = computed(() => summarizeTrades(this.filteredTrades()));
  /** 入選紀錄的狀態篩選 */
  tradeStatusFilter = signal<TradeStatusFilter>('ALL');
  readonly tradeStatusOptions: { key: TradeStatusFilter; label: string }[] = [
    { key: 'ALL', label: '全部' },
    { key: 'HOLDING', label: '持有中' },
    { key: 'PROFIT', label: '獲利' },
    { key: 'LOSS', label: '虧損' },
  ];
  /** 目前點選的紀錄（代號 + 入選日），用來標示選取的那一列 */
  selectedTradeKey = signal<string | null>(null);
  /** 全部電子股回測進度；null = 沒在跑 */
  fullBacktestProgress = signal<{ done: number; total: number } | null>(null);

  // =========================
  // 掃描器 (Scanner)
  // =========================
  isScanning = false;
  scanProgress = signal<ScanProgress>({
    scanned: 0,
    total: 0,
    percent: 0,
    doubleGoldCount: 0,
    rsiGoldCount: 0,
    macdGoldCount: 0,
    tripleCount: 0,
    tripleShortCount: 0,
    failedCount: 0,
    isCompleted: false,
  });
  scannedStocks = signal<TechnicalIndicators[]>([]);
  private abortController: AbortController | null = null;

  // =========================
  // 當前選中檢視的個股
  // =========================
  selectedStockCode = signal<string>('2330');

  // =========================
  // 手動查詢新增 Dialog
  // =========================
  isAddDialogVisible = false;
  newStockCode = signal('');
  /** 上市、上櫃的股票名稱；打開查詢視窗才讀 */
  private stockNames = signal<Map<string, StockInfo>>(new Map());
  readonly stockSuggestions = computed(() => suggestStocks(this.newStockCode(), this.stockNames()));
  /** 查過的、不在雷達清單裡的股票（上櫃、非電子），只給右側面板看 */
  private lookups = signal<TechnicalIndicators[]>([]);
  isSearchingManual = false;
  manualSearchResult: TechnicalIndicators | null = null;
  manualSearchError = '';

  // Toast 訊息提示
  toastMessage = '';
  /** 有值時，提示旁邊會出現「復原」 */
  toastUndo: (() => void) | null = null;
  private toastTimer: any = null;

  private subs = new Subscription();

  constructor(
    private twseService: TwseService,
    private techService: TechnicalAnalysisService,
    private stockMetricsService: StockMetricsService,
    private stockInfo: StockInfoService,
  ) {
    // 查詢視窗一出現就能直接打字，Esc 也才能關閉
    effect(() => this.stockCodeInput()?.nativeElement.focus());
  }

  ngOnInit(): void {
    // 先把上次存的入選紀錄顯示出來，不用等網路
    this.trades.set(this.techService.getStoredTrades());
    const daily = this.loadDailyTrades();
    this.loadInitialMarketData(daily);
  }

  ngOnDestroy(): void {
    this.stopScan();
    this.subs.unsubscribe();
    if (this.toastTimer) clearTimeout(this.toastTimer);
  }

  // ==========================================
  // 初始化載入台股清單與觀察名單
  // ==========================================
  /** 換上每日排程算好的紀錄；沒有的話回傳 false */
  private async loadDailyTrades(): Promise<boolean> {
    const daily = await this.techService.loadDailyTrades();
    if (!daily) return false;
    this.dailyDataDate.set(daily.dataDate);
    this.strategyCompare.set(daily.compare ?? null);
    this.noShortCodes.set(new Set(daily.noShortSelling ?? []));
    const time = this.techService.getTradesTime();
    this.tradesRecalculatedAt.set(time > daily.generatedAt ? this.formatTime(time) : null);
    this.trades.set(this.techService.getStoredTrades());
    return true;
  }

  private loadInitialMarketData(dailyLoaded: Promise<boolean>): void {
    this.loadFundamentalAndInstitutionalData();

    // 取得最新加權指數與成交金額
    this.twseService.getMarketOverview().subscribe({
      next: (overview) => {
        this.marketOverview.set(overview);
      },
      error: (err) => console.warn('[TWSE] Failed to load market overview:', err),
    });

    this.isLoadingTwse = true;
    forkJoin({
      quotes: this.twseService.getAllStocks(),
      // 產業資料失敗時回傳 null，畫面仍可使用（只是不過濾）
      electronics: this.twseService.getElectronicsCodes().pipe(
        catchError((err) => {
          console.warn('[TWSE] Failed to load industry data:', err);
          this.showToast('無法取得產業別資料，暫時顯示全部個股');
          return of(null);
        }),
      ),
    }).subscribe({
      next: async ({ quotes, electronics }) => {
        this.isLoadingTwse = false;
        this.electronicsCodes = electronics;
        // 只留個股（不含 ETF）和電子相關股票，並依成交量由大到小排序
        this.allTwseStocks = quotes
          .filter((q) => isCommonStock(q.code))
          .filter((q) => this.isElectronics(q.code))
          .sort((a, b) => b.tradeVolume - a.tradeVolume);

        // 有每日結果就只載入右側選取的那檔，其他等點選再載；沒有才逐檔重抓
        if (await dailyLoaded) this.loadStockDetail(this.selectedStockCode());
        else this.refreshWatchlist();
      },
      error: (err) => {
        this.isLoadingTwse = false;
        console.error('[TWSE] Failed to load all stocks:', err);
        this.showToast('無法取得證交所股票清單，請確認網路連線');
      },
    });
  }

  /** 是否為電子相關股票（產業資料未載入時一律視為是） */
  private isElectronics(code: string): boolean {
    return this.electronicsCodes === null || this.electronicsCodes.has(code);
  }

  private loadFundamentalAndInstitutionalData(): void {
    this.isLoadingEps = true;
    this.subs.add(this.stockMetricsService.getCumulativeEps().subscribe({
      next: (epsByCode) => {
        this.epsByCode.set(epsByCode);
        this.isLoadingEps = false;
      },
      error: (err) => {
        console.warn('[TWSE] Failed to load EPS:', err);
        this.isLoadingEps = false;
      },
    }));

    this.isLoadingInstitutional = true;
    this.subs.add(this.stockMetricsService.getLatestInstitutionalData().subscribe({
      next: (dailyData) => {
        if (dailyData) {
          this.institutionalDataDate.set(dailyData.date + (dailyData.isPreliminary ? '，初版，晚上 8 點後更新' : ''));
          this.institutionalFlowByCode.set(dailyData.byCode);
        }
        this.isLoadingInstitutional = false;
      },
      error: (err) => {
        console.warn('[TWSE] Failed to load institutional flow:', err);
        this.isLoadingInstitutional = false;
      },
    }));
  }

  refreshStockMetrics(): void {
    this.loadFundamentalAndInstitutionalData();
  }

  /**
   * 重新計算並載入觀察名單中的所有個股
   */
  async refreshWatchlist(): Promise<void> {
    // 觀察名單 = 三條件入選紀錄，也只列出電子相關股票
    const codes = this.techService
      .getStoredWatchlistCodes()
      .filter((code) => this.isElectronics(code));
    this.trades.set(this.techService.getStoredTrades());
    if (codes.length === 0) {
      this.watchlist.set([]);
      return;
    }

    this.isLoadingWatchlist = true;
    // 目前選的那檔排第一個，使用者馬上看得到
    const selected = this.selectedStockCode();
    const queue = [...codes].sort((x, y) => Number(y === selected) - Number(x === selected));

    // 5 檔同時跑；每檔做完就更新畫面（不用等全部做完）
    let next = 0;
    const worker = async () => {
      while (next < queue.length) {
        const code = queue[next++];
        await this.loadStockDetail(code, true);
      }
    };
    await Promise.all(Array.from({ length: 5 }, () => worker()));
    this.isLoadingWatchlist = false;

    // 若當前選取的股票不在清單中，預設選取第一檔
    const list = this.watchlist();
    if (list.length > 0 && !list.some((x) => x.code === this.selectedStockCode())) {
      this.selectedStockCode.set(list[0].code);
    }
  }

  /** 抓不到股價的股票代號，右側面板要明確顯示，不能拿別檔代替 */
  failedDetailCodes = signal<Set<string>>(new Set());

  /** 正在載入右側詳細資料的股票代號 */
  loadingDetailCodes = signal<Set<string>>(new Set());

  /**
   * 載入單檔的技術指標（右側面板用），載完立刻放進清單
   * @param withBacktest 是否順便用最新價格重新回測（歷史價格有快取，不會多抓一次）
   */
  private async loadStockDetail(code: string, withBacktest = false): Promise<void> {
    if (this.loadingDetailCodes().has(code)) return;
    this.loadingDetailCodes.update((set) => new Set(set).add(code));
    this.setDetailFailed(code, false);
    try {
      const { name } = this.allTwseStocks.find((q) => q.code === code) ?? this.trades().find((t) => t.code === code) ?? { name: code };
      if (withBacktest) await this.recordBacktest(code, name);
      const indicators = await this.techService.analyzeStock({ code, name });
      if (indicators) {
        this.watchlist.update((list) => [...list.filter((x) => x.code !== code), indicators]);
      } else {
        this.setDetailFailed(code, true);
      }
    } finally {
      this.loadingDetailCodes.update((set) => {
        const copy = new Set(set);
        copy.delete(code);
        return copy;
      });
    }
  }

  private setDetailFailed(code: string, failed: boolean): void {
    this.failedDetailCodes.update((set) => {
      const copy = new Set(set);
      if (failed) copy.add(code);
      else copy.delete(code);
      return copy;
    });
  }

  // ==========================================
  // 全市場 RSI & MACD 批量掃描引擎
  // ==========================================
  async startScan(): Promise<void> {
    if (this.isScanning) return;
    if (this.allTwseStocks.length === 0) {
      this.showToast('尚在載入證交所股票清單，請稍候...');
      return;
    }

    this.isScanning = true;
    this.scannedStocks.set([]);
    this.abortController = new AbortController();

    // 1. 決定掃描標的名單
    let targetStocks: TwseDailyQuote[] = [];
    switch (this.scanScope()) {
      case 'HOT_50':
        targetStocks = this.allTwseStocks.slice(0, 50);
        break;
      case 'HOT_100':
        targetStocks = this.allTwseStocks.slice(0, 100);
        break;
      case 'TOP_300':
        targetStocks = this.allTwseStocks.slice(0, 300);
        break;
      case 'ALL_MARKET':
        targetStocks = this.allTwseStocks;
        break;
      case 'WATCHLIST':
        const watchedCodes = new Set(this.techService.getStoredWatchlistCodes());
        targetStocks = this.allTwseStocks.filter((s) => watchedCodes.has(s.code));
        break;
    }

    const total = targetStocks.length;
    let scanned = 0;
    let doubleGoldCount = 0;
    let rsiGoldCount = 0;
    let macdGoldCount = 0;
    let tripleCount = 0;
    let tripleShortCount = 0;
    let failedCount = 0; // 抓不到股價或資料不足
    let recordedCount = 0; // 本次掃描找到的入選紀錄筆數

    this.scanProgress.set({
      scanned: 0,
      total,
      percent: 0,
      doubleGoldCount: 0,
      rsiGoldCount: 0,
      macdGoldCount: 0,
      tripleCount: 0,
      tripleShortCount: 0,
      failedCount: 0,
      isCompleted: false,
    });

    // 2. 平行並行掃描 (Concurrency = 5，避免發送過急)
    const concurrency = 5;
    let currentIndex = 0;
    const accumulated: TechnicalIndicators[] = [];

    const worker = async () => {
      while (currentIndex < targetStocks.length) {
        if (this.abortController?.signal.aborted) break;

        const stock = targetStocks[currentIndex++];
        try {
          const indicators = await this.techService.analyzeStock(stock);
          if (indicators) {
            accumulated.push(indicators);
            // 抓取期間內每一天只要符合三條件 → 以那天為入選日期加入紀錄並回測
            recordedCount += (await this.recordBacktest(stock.code, stock.name)) ?? 0;
            if (indicators.isDoubleGoldenCross) doubleGoldCount++;
            if (indicators.isRsiGoldenCross) rsiGoldCount++;
            if (indicators.isMacdGoldenCross) macdGoldCount++;
            if (indicators.triple.isAllMet) tripleCount++;
            if (indicators.triple.isAllMetShort) tripleShortCount++;

            // 動態更新已掃描的股票列表
            this.scannedStocks.set([...accumulated]);
          } else {
            failedCount++;
          }
        } catch {
          failedCount++;
        }

        scanned++;
        const percent = Math.min(100, Math.round((scanned / total) * 100));

        this.scanProgress.set({
          scanned,
          total,
          percent,
          currentStock: `${stock.code} ${stock.name}`,
          doubleGoldCount,
          rsiGoldCount,
          macdGoldCount,
          tripleCount,
          tripleShortCount,
          failedCount,
          isCompleted: false,
        });
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, total) }, () => worker());
    await Promise.all(workers);

    this.isScanning = false;
    this.scanProgress.update((prev) => ({
      ...prev,
      percent: 100,
      isCompleted: true,
    }));

    this.showToast(
      `掃描完成！共分析 ${scanned - failedCount} 檔${this.failedNote(failedCount)}，今天符合三條件：作多 ${tripleCount} 檔、作空 ${tripleShortCount} 檔；${this.periodLabel}共 ${recordedCount} 筆入選紀錄已回測`,
    );
  }

  stopScan(): void {
    if (this.isScanning) {
      this.abortController?.abort();
      this.isScanning = false;
      this.showToast('已停止掃描');
    }
  }

  // ==========================================
  // 三條件入選紀錄操作
  // ==========================================

  /** 提示訊息用：有幾檔抓不到股價 */
  private failedNote(count: number): string {
    return count > 0 ? `（${count} 檔抓不到股價，未列入）` : '';
  }

  /** 回測單檔並把結果存進入選紀錄；回傳交易筆數，抓不到股價時回傳 null 並保留舊紀錄 */
  private async recordBacktest(code: string, name: string): Promise<number | null> {
    try {
      const result = await this.techService.backtestStock(code, name);
      if (!result) return null;
      this.trades.set(this.techService.mergeTrades(code, result));
      return result.length;
    } catch (err) {
      console.warn(`[Backtest] ${code} failed:`, err);
      return null;
    }
  }

  /**
   * 用即時股價對全部電子股重新回測（不受「今天成交量排名」影響，避免選股偏差）
   * 全部算完才換掉原本的紀錄；抓不到股價的股票保留原本結果
   */
  async runFullBacktest(): Promise<void> {
    if (this.fullBacktestProgress() || this.allTwseStocks.length === 0) return;
    const stocks = [...this.allTwseStocks];
    const failedCodes = new Set<string>();
    const latest: TradeRecord[] = [];
    this.fullBacktestProgress.set({ done: 0, total: stocks.length });

    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < stocks.length) {
        const s = stocks[next++];
        const result = await this.techService.backtestStock(s.code, s.name).catch(() => null);
        if (result) latest.push(...result);
        else failedCodes.add(s.code);
        done++;
        this.fullBacktestProgress.set({ done, total: stocks.length });
      }
    };
    await Promise.all(Array.from({ length: 5 }, () => worker()));
    this.fullBacktestProgress.set(null);

    if (failedCodes.size === stocks.length) {
      this.showToast('抓不到股價，保留原本的紀錄，請稍後再試');
      return;
    }
    const kept = this.trades().filter((t) => failedCodes.has(t.code));
    this.trades.set(this.techService.replaceTrades([...latest, ...kept]));
    this.techService.markTradesTime();
    this.tradesRecalculatedAt.set(this.formatTime(this.techService.getTradesTime()));
    this.showToast(`重算完成：${stocks.length - failedCodes.size} 檔${this.failedNote(failedCodes.size)}，共 ${this.trades().length} 筆紀錄`);
  }

  /** ISO 時間 → 12/23 10:50 */
  private formatTime(iso: string): string {
    const d = new Date(iso);
    const two = (n: number) => String(n).padStart(2, '0');
    return `${two(d.getMonth() + 1)}/${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
  }

  setTradeSide(side: TradeSide): void {
    this.tradeSide.set(side);
    this.tradeStatusFilter.set('ALL');
    this.tradeLimit.set(this.tradePageSize);
    this.selectedTradeKey.set(null);
  }

  showMoreTrades(): void {
    this.tradeLimit.update((n) => n + this.tradePageSize);
  }

  clearTradeFilters(): void {
    this.searchKeyword.set('');
    this.tradeStatusFilter.set('ALL');
  }

  clearScanFilters(): void {
    this.searchKeyword.set('');
    this.filterType.set('ALL');
    this.filterByMa5Bias.set(false);
  }

  removeStockFromWatchlist(code: string, event?: Event): void {
    event?.stopPropagation();
    const before = this.trades();
    this.techService.removeFromWatchlist(code);
    this.trades.set(this.techService.getStoredTrades());
    this.showToast(`已移除 ${code} 的入選紀錄`, () => this.trades.set(this.techService.replaceTrades(before)));
  }

  isWatched(code: string): boolean {
    return this.techService.isStockInWatchlist(code);
  }

  // ==========================================
  // 當前選取股票計算
  // ==========================================
  selectedStock = computed<TechnicalIndicators | null>(() => {
    const code = this.selectedStockCode();
    // 優先在目前活躍的列表中尋找
    const activeList =
      this.activeTab() === 'WATCHLIST' ? this.watchlist() : this.scannedStocks();
    const found = activeList.find((s) => s.code === code);
    if (found) return found;

    // 若沒找到，在另一列表中尋找
    const otherList =
      this.activeTab() === 'WATCHLIST' ? this.scannedStocks() : this.watchlist();
    const other = otherList.find((s) => s.code === code) ?? this.lookups().find((s) => s.code === code);
    if (other) return other;
    // 選的那檔正在載入 → 回傳 null 讓面板顯示「載入中」，不要顯示別檔
    if (this.loadingDetailCodes().has(code)) return null;
    // 抓不到股價 → 顯示「抓不到股價」，也不要拿別檔代替
    if (this.failedDetailCodes().has(code)) return null;
    return activeList[0] ?? otherList[0] ?? null;
  });

  /** 個股面板要檢查作多還是作空的條件：跟著目前的清單 */
  isDetailShort = computed(() =>
    this.activeTab() === 'WATCHLIST' ? this.isShort() : this.filterType() === 'TRIPLE_SHORT',
  );

  isTripleMet(stock: TechnicalIndicators): boolean {
    return this.isDetailShort() ? stock.triple.isAllMetShort : stock.triple.isAllMet;
  }

  /** 三條件檢查表 */
  tripleChecks(stock: TechnicalIndicators): TripleCheck[] {
    const t = stock.triple;
    const short = this.isDetailShort();
    return [
      {
        title: short ? '① MACD 柱狀體由正轉負' : '① MACD 柱狀體由負轉正',
        detail: `加權收盤價 OSC：昨 ${t.wOscPrev} → 今 ${t.wOsc}`,
        ok: short ? t.isMacdTurnNegative : t.isMacdTurnPositive,
      },
      {
        title: '② 布林通道開口放大 (20, 2)',
        detail: `帶寬 ${t.bbWidthPrev}% → ${t.bbWidth}%｜上軌 ${t.bbUpper}／下軌 ${t.bbLower}`,
        ok: t.isBollingerExpanding,
      },
      {
        title: short ? '③ 跌破 20 日線且月線向下' : '③ 站上 20 日線且月線向上',
        detail: `MA20 ${t.ma20Prev} → ${t.ma20}｜收盤 ${stock.price}`,
        ok: short ? t.isBelowFallingMa20 : t.isAboveRisingMa20,
      },
      {
        title: short
          ? `④ 離一年低點 ${YEAR_FILTER.nearPercent.SHORT}% 以內`
          : `④ 離一年高點 ${YEAR_FILTER.nearPercent.LONG}% 以內`,
        detail: short ? `目前比最低點高 ${t.fromYearLow}%` : `目前比最高點低 ${t.fromYearHigh}%`,
        ok: short ? t.isNearYearLow : t.isNearYearHigh,
      },
      {
        title: '成交量 ≥ 500 張',
        detail: `今日 ${t.volumeLots.toLocaleString()} 張`,
        ok: t.isVolumeEnough,
      },
    ];
  }

  selectedStockMetrics = computed<SelectedStockMetrics | null>(() => {
    const stock = this.selectedStock();
    if (!stock) return null;

    const latestEps = this.epsByCode().get(stock.code) ?? null;
    // 累計 EPS ÷ 季數 × 4，才是一年的
    const annualizedEps = latestEps && latestEps.value > 0 ? (latestEps.value / latestEps.quarter) * 4 : null;
    const forwardPe = annualizedEps && stock.price > 0
      ? Number((stock.price / annualizedEps).toFixed(2))
      : null;
    const institutionalFlow = this.institutionalFlowByCode().get(stock.code) ?? null;

    const signals: PotentialSignal[] = [
      { label: '今年 EPS 為正', state: latestEps ? (latestEps.value > 0 ? 'POSITIVE' : 'NEGATIVE') : 'UNKNOWN' },
      { label: '年化本益比 ≤ 20', state: forwardPe === null ? 'UNKNOWN' : (forwardPe <= 20 ? 'POSITIVE' : 'NEGATIVE') },
      { label: '法人當日合計買超', state: institutionalFlow ? (institutionalFlow.totalNetShares > 0 ? 'POSITIVE' : 'NEGATIVE') : 'UNKNOWN' },
      { label: 'RSI / MACD 雙金叉', state: stock.isDoubleGoldenCross ? 'POSITIVE' : 'NEGATIVE' },
    ];

    const evaluatedSignalCount = signals.filter((signal) => signal.state !== 'UNKNOWN').length;
    const potentialScore = signals.filter((signal) => signal.state === 'POSITIVE').length;
    const potentialLabel = evaluatedSignalCount < signals.length ? `資料不足（符合 ${potentialScore} 項）` : `四項符合 ${potentialScore} 項`;

    return {
      latestEps,
      forwardPe,
      institutionalDate: this.institutionalDataDate(),
      institutionalFlow,
      potentialScore,
      evaluatedSignalCount,
      potentialLabel,
      signals,
    };
  });

  selectStock(code: string): void {
    this.selectedStockCode.set(code);
    this.scrollToDetail();
    // 還沒載入過 → 立刻單獨載入這一檔，不用排隊等背景更新
    const loaded = [...this.watchlist(), ...this.scannedStocks(), ...this.lookups()].some((x) => x.code === code);
    if (!loaded) this.loadStockDetail(code);
  }

  private readonly detailPanel = viewChild<ElementRef<HTMLElement>>('detailPanel');

  /** 窄螢幕的詳細資料排在清單下面，點了股票要捲過去才看得到 */
  private scrollToDetail(): void {
    if (window.matchMedia('(min-width: 1024px)').matches) return;
    this.detailPanel()?.nativeElement.scrollIntoView({ behavior: 'smooth' });
  }

  scrollToTop(): void {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /** 右側面板：選到的股票還在載入中 */
  isSelectedLoading = computed(() => {
    const code = this.selectedStockCode();
    return this.loadingDetailCodes().has(code) && !this.selectedStock();
  });

  /** 右側面板：選到的股票抓不到股價 */
  isSelectedFailed = computed(
    () => this.failedDetailCodes().has(this.selectedStockCode()) && !this.selectedStock(),
  );

  /** 右側面板載入中時要顯示的名稱 */
  selectedStockName = computed(() => {
    const code = this.selectedStockCode();
    return (
      this.trades().find((t) => t.code === code)?.name ??
      this.allTwseStocks.find((q) => q.code === code)?.name ??
      code
    );
  });

  // ==========================================
  // 清單篩選與過濾
  // ==========================================
  /** 入選紀錄（套用搜尋關鍵字、只留電子股） */
  filteredTrades = computed(() => {
    const kw = this.searchKeyword().trim();
    return this.sideTrades().filter(
      (t) => this.isElectronics(t.code) && (!kw || t.code.includes(kw) || t.name.includes(kw)),
    );
  });

  /** 各狀態筆數（篩選按鈕上的數字） */
  tradeCounts = computed(() => {
    const list = this.filteredTrades();
    return {
      ALL: list.length,
      HOLDING: list.filter((t) => !isClosed(t)).length,
      PROFIT: list.filter((t) => t.status === 'PROFIT').length,
      LOSS: list.filter((t) => t.status === 'LOSS').length,
    };
  });

  /**
   * 依狀態篩選後分組：
   * - 「全部」：要動作的（待進場、準備出場）在最上面，再來是持有中、已出場（出場日新的在前）
   * - 「獲利」「虧損」：只顯示那一種，不加分組標題
   */
  tradeGroups = computed(() => {
    const list = this.filteredTrades();
    const closed = list
      .filter(isClosed)
      .sort((a, b) => (b.exitDate ?? '').localeCompare(a.exitDate ?? ''));
    const filter = this.tradeStatusFilter();
    if (filter === 'PROFIT' || filter === 'LOSS') {
      return this.nonEmptyGroups([{ key: filter, title: '', trades: closed.filter((t) => t.status === filter) }]);
    }
    const pending = list.filter((t) => t.status === 'PENDING').sort(byPriority);
    const act = this.isShort() ? '開盤融券賣出' : '收盤買進';
    const day = this.nextDayText();
    const holding = [
      { key: 'X', title: `準備出場：${day}開盤賣出，入選日新的在上面`, trades: list.filter((t) => t.status === 'EXITING') },
      { key: 'P', title: `待進場：${day}${act}，由上往下優先`, trades: pending },
      { key: 'W', title: '已跌破出場價：先等收紅再賣，入選日新的在上面', trades: list.filter((t) => t.status === 'WAITING') },
      { key: 'H', title: '持有中，入選日新的在上面', trades: list.filter((t) => t.status === 'OPEN') },
    ];
    if (filter === 'HOLDING') return this.nonEmptyGroups(holding);
    return this.nonEmptyGroups([...holding, { key: 'C', title: '已出場，出場日新的在上面', trades: closed }]);
  });

  /** 用即時股價重算過的，不一定是哪天的股價，就不寫日期 */
  private readonly nextDayText = computed(() => {
    const date = this.tradesRecalculatedAt() ? null : this.dailyDataDate();
    return date ? `下個交易日 ${shortDate(nextTradingDay(date))}` : '下個交易日';
  });

  /** 沒有要買、要賣的時候也要說，不然看不出是沒有，還是沒更新；作空是盤中就回補，沒有「準備出場」 */
  readonly idleNote = computed(() => {
    const filter = this.tradeStatusFilter();
    const trades = this.sideTrades();
    if (!trades.length || (filter !== 'ALL' && filter !== 'HOLDING')) return '';
    const isEmpty = (status: TradeRecord['status']) => !trades.some((t) => t.status === status);
    const none = [
      ...(isEmpty('PENDING') ? [this.isShort() ? '沒有要放空的（待進場）' : '沒有要買的（待進場）'] : []),
      ...(isEmpty('EXITING') && !this.isShort() ? ['沒有要賣的（準備出場）'] : []),
    ];
    return none.length ? `${this.nextDayText()}：${none.join('，')}` : '';
  });

  private nonEmptyGroups<T extends { trades: TradeRecord[] }>(groups: T[]): T[] {
    return groups.filter((g) => g.trades.length > 0);
  }

  /** 出場原因的說明 */
  exitReasonText(t: TradeRecord): string {
    const { stopLossPercent, trailingPercent } = BACKTEST_CONFIGS[t.side];
    const short = t.side === 'SHORT';
    if (t.exitReason === 'STOP') return `停損：比進場價${short ? '高' : '低'} ${stopLossPercent}%`;
    return `移動停利：從${short ? '最低' : '最高'}收盤價${short ? '反彈' : '回落'} ${trailingPercent}%`;
  }

  selectTrade(t: TradeRecord): void {
    this.selectedTradeKey.set(t.code + t.signalDate);
    this.selectStock(t.code);
  }

  filteredWatchlist = computed(() => {
    const list = this.watchlist();
    const kw = this.searchKeyword().trim();
    return list.filter((s) => {
      const matchKw = !kw || s.code.includes(kw) || s.name.includes(kw);
      if (!matchKw) return false;
      return this.matchesFilterType(s);
    });
  });

  filteredScannedStocks = computed(() => {
    const list = this.scannedStocks();
    const kw = this.searchKeyword().trim();
    return list.filter((s) => {
      const matchKw = !kw || s.code.includes(kw) || s.name.includes(kw);
      if (!matchKw) return false;
      return this.matchesFilterType(s);
    });
  });

  private matchesFilterType(s: TechnicalIndicators): boolean {
    // 條件一：若啟用「不偏離 MA5 超過 5%」過濾，必須符合 |ma5Bias| <= 5%
    if (this.filterByMa5Bias() && !s.isWithinMa5Bias) {
      return false;
    }

    switch (this.filterType()) {
      case 'DOUBLE_GOLD':
        return s.isDoubleGoldenCross;
      case 'RSI_GOLD':
        return s.isRsiGoldenCross;
      case 'MACD_GOLD':
        return s.isMacdGoldenCross;
      case 'TRIPLE':
        return s.triple.isAllMet;
      case 'TRIPLE_SHORT':
        return s.triple.isAllMetShort;
      case 'ALL':
      default:
        return true;
    }
  }

  // 統計總覽
  doubleGoldWatchlistCount = computed(
    () => this.watchlist().filter((s) => s.isDoubleGoldenCross).length,
  );
  rsiGoldWatchlistCount = computed(
    () => this.watchlist().filter((s) => s.isRsiGoldenCross).length,
  );
  macdGoldWatchlistCount = computed(
    () => this.watchlist().filter((s) => s.isMacdGoldenCross).length,
  );
  tripleWatchlistCount = computed(
    () => this.watchlist().filter((s) => s.triple.isAllMet).length,
  );

  // ==========================================
  // 手動查詢新增 Dialog
  // ==========================================
  private readonly stockCodeInput = viewChild<ElementRef<HTMLInputElement>>('stockCodeInput');

  openAddDialog(): void {
    this.newStockCode.set('');
    this.manualSearchResult = null;
    this.manualSearchError = '';
    this.isAddDialogVisible = true;
    firstValueFrom(this.stockInfo.stocks$).then((stocks) => this.stockNames.set(stocks));
  }

  /** 清單裡搜尋不到時，直接拿搜尋的字去查 */
  lookUpKeyword(): void {
    const keyword = this.searchKeyword().trim();
    this.openAddDialog();
    this.newStockCode.set(keyword);
    this.searchManualStock();
  }

  /** 上市電子股以外的說明；雷達清單裡的是空的 */
  outsideNote(stock: TechnicalIndicators): string {
    return this.isOutside(stock) ? OUTSIDE_NOTES[stock.market] : '';
  }

  /** 是不是雷達清單以外的股票；清單還沒載入時，只有上櫃的可以確定 */
  private isOutside({ code, market }: TechnicalIndicators): boolean {
    return market === '上櫃' || (this.allTwseStocks.length > 0 && !this.allTwseStocks.some((q) => q.code === code));
  }

  closeAddDialog(): void {
    this.isAddDialogVisible = false;
    this.manualSearchResult = null;
    this.manualSearchError = '';
  }

  async searchManualStock(): Promise<void> {
    const text = this.newStockCode().trim();
    if (!text) return;

    this.isSearchingManual = true;
    this.manualSearchResult = null;
    this.manualSearchError = '';
    try {
      const outcome = await this.lookUp(text);
      if (typeof outcome === 'string') this.manualSearchError = outcome;
      else this.manualSearchResult = outcome;
    } catch {
      this.manualSearchError = '技術指標運算異常，請稍後重試';
    } finally {
      this.isSearchingManual = false;
    }
  }

  /** 查一檔股票，查不到時回傳原因 */
  private async lookUp(text: string): Promise<TechnicalIndicators | string> {
    const stock = findStock(text, await firstValueFrom(this.stockInfo.stocks$));
    const code = typeof stock === 'string' ? text : stock.code;
    // 名稱清單讀不到時，還是可以用名稱找雷達清單裡的
    const quote = this.allTwseStocks.find((q) => q.code === code || q.name === code);
    if (!quote && typeof stock === 'string') return stock;
    const indicators = quote ? await this.techService.analyzeStock(quote) : await this.techService.analyzeOther(stock as StockInfo);
    return indicators ?? `抓不到「${text}」的股價，或上市未滿約兩個月、資料不足以計算 RSI / MACD。請稍後再試`;
  }

  /** 看查詢的這檔；有入選紀錄的話一併更新 */
  async confirmAddManualStock(): Promise<void> {
    const result = this.manualSearchResult;
    if (!result) return;
    const { code, name } = result;
    this.closeAddDialog();
    if (this.isOutside(result)) {
      this.lookups.update((list) => [...list.filter((s) => s.code !== code), result]);
      this.selectStock(code);
      return;
    }
    this.selectStock(code);
    const count = await this.recordBacktest(code, name);
    if (count !== null) {
      this.showToast(`${name} (${code}) ${this.periodLabel}${count ? `有 ${count} 筆入選紀錄` : '沒有符合三條件的日子'}`);
    }
  }

  // ==========================================
  // SVG 圖表繪製輔助方法
  // ==========================================

  /**
   * 產出折線圖的 SVG Path (d 屬性)
   */
  getSvgLinePath(values: number[], width: number = 380, height: number = 100, min?: number, max?: number): string {
    if (!values || values.length < 2) return '';

    const effectiveMin = min !== undefined ? min : Math.min(...values);
    const effectiveMax = max !== undefined ? max : Math.max(...values);
    const range = effectiveMax - effectiveMin || 1;

    const stepX = width / (values.length - 1);
    const points = values.map((val, idx) => {
      const x = Number((idx * stepX).toFixed(1));
      // y 座標：值越大越往上 (y 越小)
      const normalizedY = 1 - (val - effectiveMin) / range;
      const y = Number((normalizedY * (height - 16) + 8).toFixed(1));
      return `${x},${y}`;
    });

    return `M ${points.join(' L ')}`;
  }

  /**
   * 計算 MACD 柱狀體 (OSC) 的 SVG Rects
   */
  getMacdOscBars(oscValues: number[], width: number = 380, height: number = 100): Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    isUp: boolean;
    val: number;
  }> {
    if (!oscValues || oscValues.length === 0) return [];

    const absMax = Math.max(...oscValues.map((v) => Math.abs(v))) || 1;
    const zeroY = height / 2;
    const halfH = height / 2 - 8;
    const stepX = width / oscValues.length;
    const barWidth = Math.max(3, stepX - 3);

    return oscValues.map((val, idx) => {
      const isUp = val >= 0;
      const barH = Number((Math.min(1, Math.abs(val) / absMax) * halfH).toFixed(1));
      const x = Number((idx * stepX + 1.5).toFixed(1));
      const y = isUp ? Number((zeroY - barH).toFixed(1)) : zeroY;

      return {
        x,
        y,
        w: barWidth,
        h: Math.max(2, barH),
        isUp,
        val,
      };
    });
  }

  // ==========================================
  // 工具與外觀輔助
  // ==========================================
  getDirection(value: number): PriceDirection {
    if (value > 0) return 'UP';
    if (value < 0) return 'DOWN';
    return 'FLAT';
  }

  getDirectionClass(value: number): string {
    const direction = this.getDirection(value);
    if (direction === 'UP') return 'price-up';
    if (direction === 'DOWN') return 'price-down';
    return 'price-flat';
  }

  undoToast(): void {
    this.toastUndo?.();
    this.toastUndo = null;
    this.toastMessage = '';
  }

  private showToast(msg: string, undo: (() => void) | null = null): void {
    this.toastMessage = msg;
    this.toastUndo = undo;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastMessage = '';
      this.toastUndo = null;
    }, undo ? 8000 : 3200);
  }
}
