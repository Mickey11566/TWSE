import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { catchError, map, of } from 'rxjs';
import {
  BLOCK_WARRANT_BASE,
  BlockRecord,
  BlockSignals,
  BlockWarrantService,
  Verdict,
} from '../../@service/block-warrant.service';
import { ReportService } from '../../@service/report.service';
import { PageHeaderComponent } from '../../shared/page-header.component';
import { ReportSectionComponent } from '../../shared/report-section.component';

type VerdictFilter = Verdict | 'SIGNAL' | 'ALL';

/** 順序＝表格排序 */
const VERDICTS: { key: Verdict; label: string; hint: string; badge: string }[] = [
  { key: 'same_dir_buy', label: '同向買入', hint: '鉅額買進，權證也強勢連買', badge: 'bg-[#b82e1f] text-white' },
  { key: 'lean_buy', label: '偏買', hint: '鉅額買或中性，權證偏買', badge: 'bg-[#fbeae7] text-[#8f2d1e]' },
  { key: 'hedge_suspect', label: '避險換倉', hint: '賣現貨、買權證，剔除不買', badge: 'bg-amber-100 text-amber-900' },
  { key: 'sell_avoid', label: '出貨避開', hint: '鉅額賣出，權證沒有買盤', badge: 'bg-emerald-100 text-emerald-900' },
  { key: 'unclear', label: '不明', hint: '權證成交太少或證據矛盾', badge: 'bg-[#f5efee] text-[#705e5e]' },
];

const DIRECTIONS = { buy: '買', sell: '賣', neutral: '中性' };

interface ResonanceRow {
  code: string;
  name: string;
  verdicts: (Verdict | null)[];
  buy: number;
  hedge: number;
}

/** 鉅額交易方向 × 權證資金流 */
@Component({
  selector: 'app-block-warrant',
  standalone: true,
  imports: [DecimalPipe, FormsModule, PageHeaderComponent, ReportSectionComponent],
  templateUrl: './block-warrant.component.html',
})
export class BlockWarrantComponent {
  readonly verdicts = VERDICTS;
  readonly directions = DIRECTIONS;
  readonly summary = VERDICTS.filter((v) => v.key !== 'unclear');

  /** undefined＝載入中、null＝失敗 */
  readonly data = toSignal(inject(BlockWarrantService).load().pipe(catchError(() => of(null))));

  /** 逐筆明細只有 report.html 有，signals.json 沒提供 */
  readonly details = toSignal(
    inject(ReportService)
      .load(`${BLOCK_WARRANT_BASE}report.html`)
      .pipe(
        map((r) => r.sections.find((s) => s.title.includes('逐筆明細')) ?? null),
        catchError(() => of(null)),
      ),
  );

  private readonly pickedWindow = signal<string | null>(null);
  readonly filter = signal<VerdictFilter>('SIGNAL');
  readonly keyword = signal('');

  readonly window = computed(() => this.pickedWindow() ?? this.data()?.primary_window ?? '');
  readonly windows = computed(() => this.data()?.params.windows ?? []);
  private readonly records = computed(
    () => this.data()?.windows[this.window()]?.block_directions ?? [],
  );

  readonly counts = computed(() => {
    const counts = Object.fromEntries(VERDICTS.map((v) => [v.key, 0])) as Record<Verdict, number>;
    for (const r of this.records()) counts[r.verdict]++;
    return counts;
  });

  readonly filters = computed(() => {
    const counts = this.counts();
    const total = this.records().length;
    return [
      { key: 'SIGNAL' as VerdictFilter, label: '有訊號', count: total - counts.unclear },
      ...VERDICTS.map((v) => ({ key: v.key as VerdictFilter, label: v.label, count: counts[v.key] })),
      { key: 'ALL' as VerdictFilter, label: '全部', count: total },
    ];
  });

  readonly rows = computed(() => {
    const filter = this.filter();
    const keyword = this.keyword().trim();
    return this.records()
      .filter(
        (r) =>
          filter === 'ALL' || (filter === 'SIGNAL' ? r.verdict !== 'unclear' : r.verdict === filter),
      )
      .filter((r) => !keyword || r.code.includes(keyword) || r.name.includes(keyword))
      .sort((a, b) => rank(a.verdict) - rank(b.verdict) || b.blk_value - a.blk_value);
  });

  readonly resonance = computed(() => {
    const data = this.data();
    return data ? buildResonance(data) : [];
  });

  selectWindow(key: string): void {
    this.pickedWindow.set(key);
  }

  windowLabel(key: string): string {
    return key === 'W3' ? '週三→下週三' : `近 ${key} 日`;
  }

  verdict(key: Verdict) {
    return VERDICTS[rank(key)];
  }

  toneClass(value: number | null): string {
    return !value ? '' : value > 0 ? 'price-up' : 'price-down';
  }

  signed(value: number | null, digits: number, unit = ''): string {
    if (value === null) return '—';
    return `${value > 0 ? '+' : ''}${value.toFixed(digits)}${unit}`;
  }

  /** 權證品質：門檻和 tw-block-warrant 的 update.py 相同 */
  quality(r: BlockRecord): string {
    if (r.wq === null) return '—';
    return r.wq >= 0.7 ? '優' : r.wq >= 0.4 ? '中' : '差';
  }
}

function rank(verdict: Verdict): number {
  return VERDICTS.findIndex((v) => v.key === verdict);
}

/** 同一檔在各偵查窗的判定；只列出至少一窗有「同向買入」或「避險換倉」的標的 */
export function buildResonance(data: BlockSignals): ResonanceRow[] {
  const rows = new Map<string, ResonanceRow>();
  data.params.windows.forEach((key, i) => {
    for (const r of data.windows[key]?.block_directions ?? []) {
      let row = rows.get(r.code);
      if (!row) {
        row = { code: r.code, name: r.name, verdicts: data.params.windows.map(() => null), buy: 0, hedge: 0 };
        rows.set(r.code, row);
      }
      row.verdicts[i] = r.verdict;
      if (r.verdict === 'same_dir_buy') row.buy++;
      if (r.verdict === 'hedge_suspect') row.hedge++;
    }
  });
  return Array.from(rows.values())
    .filter((r) => r.buy + r.hedge > 0)
    .sort((a, b) => b.buy - a.buy || b.hedge - a.hedge || a.code.localeCompare(b.code));
}
