import { Component, computed, input, ChangeDetectionStrategy } from '@angular/core';
import type { Score } from '../models/score.model';

/** 2008～2026 年的 0050（含息），用證交所公布的股價算的固定數字 */
export const LONG_TERM_MARKET = { marketAnnual: '+13.1%', marketDrawdown: '-52%' };

/** 成績卡：操作單和每個 AI 策略都用同一張。「以後大概」和「近幾年模擬」分開寫，才不會拿近幾年的好成績估計以後 */
@Component({
  selector: 'app-score-card',
  standalone: true,
  host: { class: 'block rounded-xl border border-[#e8dedd] bg-white p-4.5 shadow-xs' },
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <h2 class="text-base font-bold text-[#4a1c1c]">成績：要估計以後，看<span class="mx-0.5 rounded bg-[#fbe9e6] px-1.5 py-0.5 text-[#b82e1f]">以後大概</span>這一欄</h2>
    <table class="mt-3 w-full max-w-2xl text-right">
      <thead class="break-keep text-xs text-muted">
        <tr>
          <th></th>
          <th class="rounded-t bg-[#fdf4f2] px-3 pt-2 pb-1 font-bold text-[#4a1c1c]">以後大概<span class="block font-normal text-muted">2008～2026 年估的</span></th>
          <th class="px-3 pt-2 pb-1 font-semibold">{{ from() }} 起模擬<span class="block font-normal">近幾年的回測</span></th>
        </tr>
      </thead>
      <tbody class="font-mono">
        @for (row of rows(); track row.name) {
          <tr>
            <th class="pt-1.5 text-left font-sans text-sm font-semibold text-body">{{ row.name }}</th>
            <td class="bg-[#fdf4f2] px-3 pt-1.5 text-3xl font-extrabold" [class.price-up]="row.isReturn && row.expected.startsWith('+')">{{ row.expected }}</td>
            <td class="px-3 pt-1.5 text-xl font-bold">{{ row.simulated }}</td>
          </tr>
          <tr class="text-sm text-muted" [class.rounded-b]="$last">
            <th class="pb-1.5 text-left font-sans text-xs font-normal">同期 0050</th>
            <td class="bg-[#fdf4f2] px-3 pb-1.5" [class.rounded-b]="$last">{{ row.expectedMarket }}</td>
            <td class="px-3 pb-1.5">{{ row.simulatedMarket }}</td>
          </tr>
        }
      </tbody>
    </table>
    <ng-content />
  `,
})
export class ScoreCardComponent {
  expected = input.required<Score>();
  simulated = input.required<Score>();
  /** 模擬從哪個月開始，例如 2022/01 */
  from = input.required<string>();

  readonly rows = computed(() => {
    const [e, s] = [this.expected(), this.simulated()];
    return [
      { name: '平均年化報酬', isReturn: true, expected: e.annual, simulated: s.annual, expectedMarket: e.marketAnnual, simulatedMarket: s.marketAnnual },
      { name: '最大回撤', isReturn: false, expected: e.drawdown, simulated: s.drawdown, expectedMarket: e.marketDrawdown, simulatedMarket: s.marketDrawdown },
    ];
  });
}
