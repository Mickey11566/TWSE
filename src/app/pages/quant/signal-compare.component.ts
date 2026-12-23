import { Component, computed, DestroyRef, effect, inject, input, signal, untracked, ChangeDetectionStrategy } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { BlockWarrantService, VERDICTS } from '../../@service/block-warrant.service';
import { compareCodes, compareRow, extractAiSignals } from '../../@service/signal-compare';
import { COMPARE_LEGENDS } from '../../shared/legend';
import { LegendComponent } from '../../shared/legend.component';
import { StockInfoService, yahooUrl } from '../../@service/stock-info.service';
import { TechnicalAnalysisService } from '../../@service/technical-analysis.service';
import type { Report } from '../../models/report.model';
import type { AiSignal, CompareRow, RadarSignal, Stance, Verdict3 } from '../../models/signal-compare.model';
import type { SignalRating } from '../../models/technical-analysis.model';

/** 同時最多向 Yahoo 抓幾檔，避免一次打太多 */
const PARALLEL = 4;

/** 順序＝表格排序；衝突最需要注意，排最前面 */
const RESULTS: { key: Verdict3; label: string; hint: string; badge: string }[] = [
  { key: 'conflict', label: '訊號衝突', hint: '有來源偏多，也有來源偏空', badge: 'bg-amber-100 text-amber-900' },
  { key: 'agree', label: '方向一致', hint: '兩個以上來源偏多，沒有偏空', badge: 'bg-[#b82e1f] text-white' },
  { key: 'single', label: '單一訊號', hint: '只有一個來源偏多', badge: 'bg-[#fbeae7] text-[#8f2d1e]' },
  { key: 'weak', label: '無偏多訊號', hint: '沒有來源偏多', badge: 'bg-[#f5efee] text-muted' },
];

const AI_LABELS: Record<AiSignal['status'], string> = { pick: '入選', candidate: '候補', watch: '觀察' };

const RADAR_LABELS: Record<SignalRating, string> = {
  DOUBLE_GOLD: '雙金叉',
  RSI_GOLD: '僅 RSI 金叉',
  MACD_GOLD: '僅 MACD 金叉',
  NEUTRAL: '盤整',
  DEATH_CROSS: '雙死叉',
};

const STANCE_CLASS: Record<Stance, string> = {
  bull: 'price-up font-semibold',
  bear: 'price-down font-semibold',
  neutral: 'text-body',
  none: 'text-dim',
};

/** 同一檔股票在 AI 策略、鉅額權證、台股雷達的看法對照 */
@Component({
  selector: 'app-signal-compare',
  standalone: true,
  imports: [LegendComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './signal-compare.component.html',
})
export class SignalCompareComponent {
  /** SURGE PRO 當日報表（四個策略的選股訊號相同） */
  report = input.required<Report>();

  readonly legends = COMPARE_LEGENDS;
  readonly results = RESULTS;
  readonly radarLabels = RADAR_LABELS;
  readonly stanceClass = STANCE_CLASS;
  readonly yahooUrl = yahooUrl;

  /** undefined＝載入中、null＝失敗 */
  readonly block = toSignal(inject(BlockWarrantService).load().pipe(catchError(() => of(null))));
  readonly stocks = toSignal(inject(StockInfoService).stocks$);
  readonly filter = signal<Verdict3 | 'ALL'>('ALL');

  private readonly tech = inject(TechnicalAnalysisService);
  private readonly radar = signal(new Map<string, RadarSignal>());
  private destroyed = false;

  private readonly ai = computed(() => extractAiSignals(this.report()));
  readonly codes = computed(() => {
    const block = this.block();
    return block ? compareCodes(this.ai(), block) : [];
  });
  readonly loadedCount = computed(() => this.radar().size);
  readonly isLoadingRadar = computed(() => this.loadedCount() < this.codes().length);
  readonly missingRadar = computed(
    () => Array.from(this.radar().values()).filter((r) => r.rating === null).length,
  );
  readonly radarDate = computed(
    () => Array.from(this.radar().values()).map((r) => r.date ?? '').sort().at(-1) ?? '',
  );

  readonly rows = computed<CompareRow[]>(() => {
    const block = this.block();
    if (!block) return [];
    const order = (row: CompareRow) => RESULTS.findIndex((r) => r.key === row.verdict);
    return this.codes()
      .map((code) => compareRow(code, this.ai(), block, this.radar().get(code) ?? null))
      .sort((a, b) => order(a) - order(b) || b.bulls - a.bulls || (a.ai?.rank ?? 99) - (b.ai?.rank ?? 99));
  });
  readonly visibleRows = computed(() =>
    this.rows().filter((r) => this.filter() === 'ALL' || r.verdict === this.filter()),
  );
  readonly counts = computed(() => {
    const counts: Record<Verdict3, number> = { conflict: 0, agree: 0, single: 0, weak: 0 };
    for (const row of this.rows()) counts[row.verdict]++;
    return counts;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    // 要先有股票清單與上市／上櫃資訊，才能抓股價
    effect(() => {
      const codes = this.codes();
      if (codes.length && this.stocks()) untracked(() => void this.loadRadar(codes));
    });
  }

  result(key: Verdict3) {
    return RESULTS.find((r) => r.key === key)!;
  }

  aiLabel(signal: AiSignal): string {
    return AI_LABELS[signal.status] + (signal.rank ? ` #${signal.rank}` : '');
  }

  blockLabel(row: CompareRow): string {
    return VERDICTS.find((v) => v.key === row.block?.verdict)?.label ?? '';
  }

  toggle(key: Verdict3): void {
    this.filter.update((f) => (f === key ? 'ALL' : key));
  }

  private async loadRadar(codes: string[]): Promise<void> {
    const queue = [...codes];
    const worker = async () => {
      for (let code = queue.shift(); code && !this.destroyed; code = queue.shift()) {
        const result = await this.analyze(code);
        this.radar.update((m) => new Map(m).set(code, result));
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
  }

  private async analyze(code: string): Promise<RadarSignal> {
    const stock = this.stocks()?.get(code);
    const suffix = stock?.market === 'TPEX' ? '.TWO' : '.TW';
    const history = await this.tech.getStockHistory(code, suffix);
    if (!history) return { rating: null };

    const close = history.closes.at(-1)!;
    const change = history.latestChange ?? 0;
    const result = await this.tech.analyzeStock(
      {
        code,
        name: stock?.name ?? '',
        tradeVolume: history.volumes.at(-1) ?? 0,
        open: history.opens.at(-1) ?? close,
        high: history.highs.at(-1) ?? close,
        low: history.lows.at(-1) ?? close,
        close,
        change,
        previousClose: close - change,
      },
      suffix,
    );
    if (!result) return { rating: null };
    return {
      rating: result.signalRating,
      rsi6: result.rsi6,
      rsi12: result.rsi12,
      osc: result.osc,
      date: history.latestDate?.replaceAll('/', '-'),
    };
  }
}
