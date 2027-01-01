import { Component, computed, input, ChangeDetectionStrategy } from '@angular/core';
import type { Score } from '../models/score.model';

/** 2008～2026 年的 0050（含息），用證交所公布的股價算的固定數字 */
export const LONG_TERM_MARKET = { marketAnnual: '+13.1%', marketDrawdown: '-52%' };

/** 成績卡：操作單、台股雷達和每個 AI 策略都用同一張，寫清楚從哪個月開始回測，旁邊放同期的 0050 */
@Component({
  selector: 'app-score-card',
  standalone: true,
  host: { class: 'block rounded-xl border border-[#e8dedd] bg-white p-4.5 shadow-xs' },
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <h2 class="text-base font-bold text-[#4a1c1c]">成績：{{ from() }} 起的回測</h2>
    <table class="mt-3 w-full max-w-xl text-right">
      <thead class="break-keep text-xs text-muted">
        <tr>
          <th></th>
          <th class="rounded-t bg-[#fdf4f2] px-3 pt-2 pb-1 font-bold text-[#4a1c1c]">策略</th>
          <th class="px-3 pt-2 pb-1 font-semibold">同期 0050</th>
        </tr>
      </thead>
      <tbody class="font-mono">
        @for (row of rows(); track row.name) {
          <tr>
            <th class="py-1.5 text-left font-sans text-sm font-semibold text-body">{{ row.name }}</th>
            <td class="bg-[#fdf4f2] px-3 py-1.5 text-3xl font-extrabold" [class.rounded-b]="$last" [class.price-up]="row.isReturn && row.value.startsWith('+')">{{ row.value }}</td>
            <td class="px-3 py-1.5 text-xl font-bold text-muted">{{ row.market }}</td>
          </tr>
        }
      </tbody>
    </table>
    <ng-content />
  `,
})
export class ScoreCardComponent {
  simulated = input.required<Score>();
  /** 模擬從哪個月開始，例如 2022/01 */
  from = input.required<string>();

  readonly rows = computed(() => {
    const s = this.simulated();
    return [
      { name: '平均年化報酬', isReturn: true, value: s.annual, market: s.marketAnnual },
      { name: '最大回撤', isReturn: false, value: s.drawdown, market: s.marketDrawdown },
    ];
  });
}
