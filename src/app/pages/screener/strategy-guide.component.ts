import { Component, computed, input, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BACKTEST_CONFIGS } from '../../@service/backtest';
import { PORTFOLIO_SLOTS } from '../../@service/portfolio';
import { PRICE_WARNING, YEAR_FILTER } from '../../@service/triple-signal';
import { CollapsibleComponent } from '../../shared/collapsible.component';
import { LONG_TERM_MARKET } from '../../shared/score-card.component';
import { LONG_TERM as AI_LONG_TERM } from '../quant/strategies';
import type { TradeSide } from '../../models/backtest.model';
import type { Score } from '../../models/score.model';

/** 長期驗證成績：上市電子股 2008～2026 年，2026/12/26 用證交所公布的股價算的固定數字，不會每天更新；檔數和滑價都一樣 */
const LONG_TERM = [
  { name: '台股雷達（現在的規則）', annual: '+18.0%', drawdown: '-21%', isMine: true },
  { name: '2026/12/23 以前的規則（開盤買、跌破隔天就賣）', annual: '+16.9%', drawdown: '-22%', isMine: false },
  { name: '舊規則（停損 10%、停利 30%）', annual: '+12.6%', drawdown: '-28%', isMine: false },
  { name: '大盤（0050）', annual: LONG_TERM_MARKET.marketAnnual, drawdown: LONG_TERM_MARKET.marketDrawdown, isMine: false },
];
/** 成績卡的「以後大概」：上表的第一列；liquid 是只買日均成交額 3 千萬以上的 */
export const RADAR_EXPECTED: Score = { annual: '+18%', drawdown: '-21%', ...LONG_TERM_MARKET };
export const RADAR_LIQUID = { annual: '+15%', drawdown: '-22%' };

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
  /** 和 AI 量化策略頁同一份數字 */
  readonly surgePro = AI_LONG_TERM['surge-pro'].expected;
}
