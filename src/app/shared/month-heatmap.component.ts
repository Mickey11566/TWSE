import { Component, computed, input, ChangeDetectionStrategy } from '@angular/core';
import { priceTone, signed } from './plan-text';
import { TableScrollComponent } from './table-scroll.component';
import type { HeatmapRow } from '../models/report.model';

const MAX_PERCENT = 20; // 漲跌超過這麼多，顏色就不再加深

/** 月報酬熱圖：一列一年。全年放在年份旁邊，手機不用往右滑就看得到；有同期 0050 的話一起列出來比較 */
@Component({
  selector: 'app-month-heatmap',
  standalone: true,
  imports: [TableScrollComponent],
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <app-table-scroll>
    <table class="w-full min-w-[720px] border-separate border-spacing-0.5 text-center font-mono text-xs">
      <thead class="text-muted">
        <tr>
          <th class="px-2 py-1.5">年</th>
          <th class="px-2 py-1.5">全年</th>
          @if (hasMarket()) { <th class="px-2 py-1.5">0050</th> }
          @for (m of months; track m) { <th class="px-2 py-1.5">{{ m }} 月</th> }
        </tr>
      </thead>
      <tbody>
        @for (row of rows(); track row.year) {
          @let total = row.total ?? totalOf(row.months);
          <tr>
            <th class="px-2 py-1.5 text-body">{{ row.year }}</th>
            <td class="px-2 py-1.5 text-sm font-bold" [class]="tone(total)">{{ text(total) }}</td>
            @if (hasMarket()) { <td class="px-2 py-1.5 text-sm text-body">{{ row.market === undefined ? '' : text(row.market) }}</td> }
            @for (value of row.months; track $index) {
              <td class="rounded px-2 py-1.5 text-[#241c1c]" [style.background]="color(value)">{{ value === null ? '' : text(value) }}</td>
            }
          </tr>
        }
      </tbody>
    </table>
    </app-table-scroll>
  `,
})
export class MonthHeatmapComponent {
  rows = input.required<HeatmapRow[]>();

  readonly months = Array.from({ length: 12 }, (_, i) => i + 1);
  readonly tone = priceTone;
  readonly hasMarket = computed(() => this.rows().some((r) => r.market !== undefined));

  text(value: number): string {
    return `${signed(value)}${value.toFixed(1)}%`;
  }

  /** 每個月接起來就是全年；沒有資料的月份跳過 */
  totalOf(months: HeatmapRow['months']): number {
    return (months.reduce<number>((total, value) => total * (1 + (value ?? 0) / 100), 1) - 1) * 100;
  }

  /** 底色：漲紅跌綠，幅度越大越深 */
  color(value: number | null): string {
    if (value === null) return 'transparent';
    const alpha = (Math.min(Math.abs(value), MAX_PERCENT) / MAX_PERCENT) * 0.55;
    return value >= 0 ? `rgba(194, 63, 45, ${alpha})` : `rgba(22, 128, 95, ${alpha})`;
  }
}
