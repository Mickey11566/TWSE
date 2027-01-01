import { Component, computed, input, ChangeDetectionStrategy } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import type { StrategyCard } from '../../models/quant.model';

/** 總覽頁的卡片：每一張都寫從哪個月開始的回測成績，最後一張是 0050，方便比較 */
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
        <ng-container *ngTemplateOutlet="scores; context: { $implicit: card.result }" />
      </a>
    }
    @if (market(); as result) {
      <article class="flex flex-col rounded-xl border border-dashed border-[#d9c3bf] bg-white p-4.5">
        <h2 class="text-base font-bold text-body">0050 · 比較標準</h2>
        <p class="mt-2 text-xs leading-relaxed text-muted">買進以後一直抱著，含股利。策略的年化比它低，代表不如直接買 0050。</p>
        <ng-container *ngTemplateOutlet="scores; context: { $implicit: result }" />
      </article>
    }
    <ng-template #scores let-result>
      @if (result) {
        <div class="mt-auto pt-4">
          <p class="text-2xs font-semibold text-[#4a1c1c]">{{ result.from }} 起的回測</p>
          <dl class="mt-1 flex gap-6 font-mono">
            <div>
              <dt class="font-sans text-2xs text-muted">年化報酬</dt>
              <dd class="text-2xl font-bold" [class.price-up]="result.annual.startsWith('+')">{{ result.annual }}</dd>
            </div>
            <div>
              <dt class="font-sans text-2xs text-muted">最大回撤</dt>
              <dd class="text-2xl font-bold">{{ result.drawdown }}</dd>
            </div>
          </dl>
        </div>
      }
    </ng-template>
  `,
})
export class StrategyCardsComponent {
  cards = input.required<StrategyCard[]>();

  readonly rows = computed(() =>
    this.cards().map((card) => ({ ...card, result: card.score && { from: card.score.from, ...card.score.simulated } })),
  );

  readonly market = computed(() => {
    const score = this.cards().find((c) => c.score)?.score;
    if (!score) return null;
    return { from: score.from, annual: score.simulated.marketAnnual, drawdown: score.simulated.marketDrawdown };
  });
}
