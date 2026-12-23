import { Component, computed, input, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BACKTEST_CONFIGS } from '../../@service/backtest';
import { PORTFOLIO_SLOTS } from '../../@service/portfolio';
import { PRICE_WARNING, YEAR_FILTER } from '../../@service/triple-signal';
import { CollapsibleComponent } from '../../shared/collapsible.component';
import type { TradeSide } from '../../models/backtest.model';

/** 長期驗證成績：2026/12/24 用上市電子股 19 年股價算的固定數字，不會每天更新 */
const LONG_TERM = [
  { name: '台股雷達（現在的規則）', annual: '+18.3%', drawdown: '-19%', isMine: true },
  { name: '2026/12/23 以前的規則（開盤買、跌破隔天就賣）', annual: '+16.7%', drawdown: '-23%', isMine: false },
  { name: '舊規則（停損 10%、停利 30%）', annual: '+8.0%', drawdown: '-40%', isMine: false },
  { name: '大盤（0050，2010 年前用加權指數）', annual: '+12.8%', drawdown: '-56%', isMine: false },
];

/** 說明用了哪些策略、建議怎麼做，以及使用前要知道的限制 */
@Component({
  selector: 'app-strategy-guide',
  standalone: true,
  imports: [RouterLink, CollapsibleComponent],
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './strategy-guide.component.html',
})
export class StrategyGuideComponent {
  side = input.required<TradeSide>();
  /** 目前方向的平均每筆報酬 % */
  averagePercent = input.required<number | null>();

  readonly isShort = computed(() => this.side() === 'SHORT');
  readonly config = computed(() => BACKTEST_CONFIGS[this.side()]);
  readonly nearPercent = computed(() => YEAR_FILTER.nearPercent[this.side()]);
  readonly warning = PRICE_WARNING;
  readonly slots = PORTFOLIO_SLOTS;
  readonly longTerm = LONG_TERM;
}
