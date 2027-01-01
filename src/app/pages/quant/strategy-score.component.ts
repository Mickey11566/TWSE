import { Component, computed, input, ChangeDetectionStrategy } from '@angular/core';
import { ScoreCardComponent } from '../../shared/score-card.component';
import { SWING } from './strategies';
import type { StrategyScore } from '../../models/quant.model';

/** 每個 AI 策略頁最上面的成績，和操作單同一張卡片 */
@Component({
  selector: 'app-strategy-score',
  standalone: true,
  imports: [ScoreCardComponent],
  host: { class: 'grid gap-4 sm:grid-cols-2 lg:grid-cols-[3fr_1fr]' },
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @let s = score();
    <app-score-card class="sm:col-span-2 lg:col-span-1 lg:row-span-2" [simulated]="s.simulated" [from]="s.from">
      <ul class="mt-3 list-disc space-y-0.5 pl-4 text-xs leading-relaxed text-body">
        <li><b>成績偏高的原因</b>：可以買的股票是 2026 年才挑的，等於事先知道哪些會漲，也沒有算滑價。</li>
        <li><b>數字會跳動</b>：過去的買賣已經固定，但同樣的規則，成交量只差 5%，年化就可能是 {{ swing() }}。</li>
      </ul>
      <p class="mt-2 text-xs leading-relaxed text-muted">
        {{ s.from }} 起的年化照報表的算法，一年用 252 個交易日（台股約 245 天），比操作單的算法高 1%～2%。
      </p>
    </app-score-card>
    <article class="rounded-xl border border-[#e8dedd] bg-white p-4.5 shadow-xs">
      <p class="text-xs font-semibold text-muted">勝率（已出場 {{ s.trades }} 筆）</p>
      <p class="mt-2 font-mono text-3xl font-extrabold">{{ s.winRate }}</p>
      <p class="mt-2 text-xs text-muted">平均每筆 <b class="font-mono" [class.price-up]="s.averagePercent.startsWith('+')" [class.price-down]="s.averagePercent.startsWith('-')">{{ s.averagePercent }}</b>@if (s.strategy !== 'guard') { 。含大盤太恐慌、金額算出來是 0 沒有真的下單的，這些都算沒賺 }</p>
    </article>
    <article class="rounded-xl border border-[#e8dedd] bg-white p-4.5 shadow-xs">
      <p class="text-xs font-semibold text-muted">模擬持股</p>
      <p class="mt-2 font-mono text-3xl font-extrabold">{{ s.holdings ?? '—' }}<span class="ml-1 font-sans text-xs font-medium text-muted">檔</span></p>
      <p class="mt-2 text-xs text-muted">過去的買賣固定不變，每天往後加</p>
    </article>
  `,
})
export class StrategyScoreComponent {
  score = input.required<StrategyScore>();
  readonly swing = computed(() => SWING[this.score().strategy]);
}
