import { DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of } from 'rxjs';
import { freshnessNote } from '../../@service/data-freshness';
import { PLAN_RULES, PLAN_SIZING } from '../../@service/plan-rules';
import { BackToTopComponent } from '../../shared/back-to-top.component';
import { CollapsibleComponent } from '../../shared/collapsible.component';
import { PageHeaderComponent } from '../../shared/page-header.component';
import { StockLinkComponent } from '../../shared/stock-link.component';
import type { PlanCandidate, PlanData, PlanExitReason, PlanHolding } from '../../models/plan.model';

/** 長期驗證成績：2026/12/23 用上市電子股 19 年股價算的固定數字，不會每天更新；全部用同樣較高的滑價 */
const LONG_TERM = [
  { name: '操作單（這一頁）', annual: '+19.3%', drawdown: '-23%', isMine: true },
  { name: '操作單，連電信三雄也買', annual: '+18.1%', drawdown: '-18%', isMine: false },
  { name: '台股雷達三條件', annual: '+16.7%', drawdown: '-23%', isMine: false },
  { name: '台股雷達三條件，只買日均成交額 3 千萬以上', annual: '+13.5%', drawdown: '-24%', isMine: false },
  { name: '大盤（0050，2010 年前用加權指數）', annual: '+12.8%', drawdown: '-56%', isMine: false },
];

/** 1234.5 → 1,234.5 */
const comma = (value: number) => value.toLocaleString('en-US');

/** 最差會遇到什麼：同一份 19 年回測，改規則時要一起重算 */
const WORST = { months: 27, period: '2011/06～2013/09', losingYears: 4, years: 19, worst12Months: '-19%', losingStreak: 11, worstDay: '-7.8%', worstDrawdown: '-28%' };

const EXIT_REASONS: Record<PlanExitReason, string> = { STOP: '停損', TRAILING: '從高點回落' };
const ACTIONS: Record<PlanCandidate['action'], string> = { BUY: '買進', HOLDING: '已持有', WAIT: '先等' };

/** 操作單：照規則每天要買什麼、賣什麼，以及一份從空手開始的模擬持股 */
@Component({
  selector: 'app-plan',
  standalone: true,
  imports: [DecimalPipe, BackToTopComponent, CollapsibleComponent, PageHeaderComponent, StockLinkComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './plan.component.html',
  host: { '(document:visibilitychange)': 'refreshNow()' },
})
export class PlanComponent {
  readonly rules = PLAN_RULES;
  readonly excludedNames = PLAN_RULES.excluded.map((s) => s.name).join('、');
  readonly stopLossRate = (100 - PLAN_RULES.stopLossPercent) / 100;
  readonly trailingRate = (100 - PLAN_RULES.trailingPercent) / 100;
  readonly sizing = PLAN_SIZING;
  /** 一份占總資金幾 % */
  readonly unitPercent = 100 / PLAN_RULES.slots;
  readonly longTerm = LONG_TERM;
  readonly worst = WORST;
  readonly exitReasons = EXIT_REASONS;
  readonly actions = ACTIONS;

  /** undefined＝載入中、null＝失敗 */
  readonly data = toSignal(
    inject(HttpClient)
      .get<PlanData>('data/plan.json')
      .pipe(
        map((plan) => (Array.isArray(plan?.holdings) ? plan : null)),
        catchError(() => of(null)),
      ),
  );

  /** 網頁放到隔天再打開時，要重新判斷資料是不是最新的 */
  private readonly now = signal(new Date());
  readonly note = computed(() => {
    const plan = this.data();
    return plan ? freshnessNote(plan.dataDate, this.now()) : null;
  });

  /** 下個交易日開盤要賣、要買的 */
  readonly sells = computed(() => this.data()?.holdings.filter((h) => h.exitReason) ?? []);
  readonly buys = computed(() => this.data()?.candidates.filter((c) => c.action === 'BUY') ?? []);

  readonly closedPageSize = 20;
  readonly closedLimit = signal(this.closedPageSize);

  refreshNow(): void {
    this.now.set(new Date());
  }

  /** 用一檔股票示範建議資金怎麼算 */
  sizingExample(c: PlanCandidate): string {
    const { baseVolatility, min, max } = this.sizing;
    const units = baseVolatility / c.volatility;
    const limit = units > max ? `，超過上限，改成 ${max} 份` : units < min ? `，低於下限，改成 ${min} 份` : '';
    return `${baseVolatility} ÷ ${c.volatility} ＝ ${units.toFixed(2)} 份${limit}，所以是總資金的 ${c.weightPercent}%`;
  }

  /** 出場價是怎麼算出來的 */
  basis(h: PlanHolding): string {
    if (h.stopBasis === 'TRAILING') return `最高收盤價 ${comma(h.highPrice)} × ${this.trailingRate}`;
    // 買進後有配息時，停損價會扣掉股利，和「買進價 × 0.9」不一樣
    const hasDividend = Math.abs(h.entryPrice * this.stopLossRate - h.stopPrice) > h.stopPrice * 0.005;
    return `買進價 ${comma(h.entryPrice)} × ${this.stopLossRate}${hasDividend ? '，已扣掉配息' : ''}`;
  }

  /** 現價離出場價還有幾 % */
  bufferPercent(h: PlanHolding): number {
    return (1 - h.stopPrice / h.lastPrice) * 100;
  }

  signed(value: number): string {
    return value > 0 ? '+' : '';
  }

  tone(value: number): string {
    return value > 0 ? 'price-up' : value < 0 ? 'price-down' : '';
  }
}
