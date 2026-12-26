import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { catchError, map, of } from 'rxjs';
import { BLOCK_WARRANT_BASE, BlockWarrantService, VERDICTS } from '../../@service/block-warrant.service';
import { newestFirst } from '../../@service/newest-first';
import { ReportService } from '../../@service/report.service';
import { BackToTopComponent } from '../../shared/back-to-top.component';
import { BLOCK_LEGENDS } from '../../shared/legend';
import { LegendComponent } from '../../shared/legend.component';
import { PageHeaderComponent } from '../../shared/page-header.component';
import { ReportSectionComponent } from '../../shared/report-section.component';
import { StaleNoteComponent } from '../../shared/stale-note.component';
import { TableScrollComponent } from '../../shared/table-scroll.component';
import type {
  BlockRecord,
  BlockSignals,
  ResonanceRow,
  Verdict,
  VerdictFilter,
} from '../../models/block-warrant.model';

const DIRECTIONS = { buy: '買', sell: '賣', neutral: '中性' };

/** 鉅額交易方向 × 權證資金流 */
@Component({
  selector: 'app-block-warrant',
  standalone: true,
  imports: [DecimalPipe, FormsModule, BackToTopComponent, LegendComponent, PageHeaderComponent, ReportSectionComponent, StaleNoteComponent, TableScrollComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './block-warrant.component.html',
})
export class BlockWarrantComponent {
  readonly legends = BLOCK_LEGENDS;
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
        map((section) => section && newestFirst(section)),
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

  /** 有搜尋但目前判定下沒結果時，其他判定裡符合的檔數 */
  readonly hiddenMatches = computed(() => {
    const keyword = this.keyword().trim();
    if (!keyword || this.filter() === 'ALL') return 0;
    return this.records().filter((r) => r.code.includes(keyword) || r.name.includes(keyword)).length;
  });

  readonly resonance = computed(() => {
    const data = this.data();
    return data ? buildResonance(data) : [];
  });

  /** 再按一次同一張卡片就回到「有訊號」 */
  toggleFilter(key: Verdict): void {
    this.filter.update((f) => (f === key ? 'SIGNAL' : key));
  }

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
