import { Component, computed, input, ChangeDetectionStrategy } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { LONG_TERM } from './strategies';
import { LONG_TERM_MARKET } from '../../shared/score-card.component';
import type { StrategyCard } from '../../models/quant.model';

/** 總覽頁的卡片：每一張都是「以後大概」和「近幾年模擬」兩欄，最後一張是 0050，方便比較 */
@Component({
  selector: 'app-strategy-cards',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink],
  host: { class: 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3' },
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @for (card of rows(); track card.key) {
      <a [routerLink]="['/quant', card.key]" class="flex flex-col rounded-xl border border-[#e8dedd] bg-white p-4.5 shadow-xs transition-colors hover:border-[#4a1c1c]">
        <h2 class="text-base font-bold text-[#8f2d1e]">{{ card.tag }}</h2>
        <p class="mt-2 text-xs leading-relaxed text-muted">{{ card.desc }}</p>
        <ng-container *ngTemplateOutlet="scores; context: { $implicit: card.columns }" />
      </a>
    }
    @if (market(); as columns) {
      <article class="flex flex-col rounded-xl border border-dashed border-[#d9c3bf] bg-white p-4.5">
        <h2 class="text-base font-bold text-body">0050 · 比較標準</h2>
        <p class="mt-2 text-xs leading-relaxed text-muted">買進以後一直抱著，含股利。策略的「以後大概」比它低，代表不如直接買 0050。</p>
        <ng-container *ngTemplateOutlet="scores; context: { $implicit: columns }" />
      </article>
    }
    <ng-template #scores let-columns>
      @if (columns.length) {
        <table class="mt-auto w-full text-right">
          <thead class="text-2xs text-muted">
            <tr>
              <th class="pt-4"></th>
              @for (c of columns; track c.name; let first = $first) { <th class="px-2 pt-4 pb-1 font-semibold" [class.text-[#4a1c1c]]="first">{{ c.name }}</th> }
            </tr>
          </thead>
          <tbody class="font-mono">
            <tr>
              <th class="text-left font-sans text-2xs font-normal text-muted">年化報酬</th>
              @for (c of columns; track c.name; let first = $first) { <td class="px-2 text-lg font-bold" [class.bg-[#fdf4f2]]="first" [class.price-up]="first && c.annual.startsWith('+')">{{ c.annual }}</td> }
            </tr>
            <tr>
              <th class="text-left font-sans text-2xs font-normal text-muted">最大回撤</th>
              @for (c of columns; track c.name; let first = $first) { <td class="px-2 text-lg font-bold" [class.bg-[#fdf4f2]]="first">{{ c.drawdown }}</td> }
            </tr>
          </tbody>
        </table>
      }
    </ng-template>
  `,
})
export class StrategyCardsComponent {
  cards = input.required<StrategyCard[]>();

  readonly rows = computed(() =>
    this.cards().map((card) => {
      const { score } = card;
      const columns = score ? [{ name: '以後大概', ...LONG_TERM[score.strategy].expected }, { name: `${score.from} 起模擬`, ...score.simulated }] : [];
      return { ...card, columns };
    }),
  );

  readonly market = computed(() => {
    const score = this.cards().find((c) => c.score)?.score;
    if (!score) return null;
    return [
      { name: '以後大概', annual: LONG_TERM_MARKET.marketAnnual, drawdown: LONG_TERM_MARKET.marketDrawdown },
      { name: `${score.from} 起`, annual: score.simulated.marketAnnual, drawdown: score.simulated.marketDrawdown },
    ];
  });
}
