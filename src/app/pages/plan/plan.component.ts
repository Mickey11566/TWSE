import { DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of } from 'rxjs';
import { PLAN_RULES } from '../../@service/plan-rules';
import { BackToTopComponent } from '../../shared/back-to-top.component';
import { CollapsibleComponent } from '../../shared/collapsible.component';
import { PageHeaderComponent } from '../../shared/page-header.component';
import { StockLinkComponent } from '../../shared/stock-link.component';
import type { PlanCandidate, PlanData, PlanExitReason } from '../../models/plan.model';

/** 長期驗證成績：2026/12/23 用上市電子股 19 年股價算的固定數字，不會每天更新；全部用同樣較高的滑價 */
const LONG_TERM = [
  { name: '操作單（這一頁）', annual: '+19.3%', drawdown: '-23%', isMine: true },
  { name: '操作單，連電信三雄也買', annual: '+18.1%', drawdown: '-18%', isMine: false },
  { name: '台股雷達三條件', annual: '+16.7%', drawdown: '-23%', isMine: false },
  { name: '台股雷達三條件，只買日均成交額 3 千萬以上', annual: '+13.5%', drawdown: '-24%', isMine: false },
  { name: '大盤（0050，2010 年前用加權指數）', annual: '+12.8%', drawdown: '-56%', isMine: false },
];

const EXIT_REASONS: Record<PlanExitReason, string> = { STOP: '停損', TRAILING: '從高點回落' };
const ACTIONS: Record<PlanCandidate['action'], string> = { BUY: '買進', HOLDING: '已持有', WAIT: '先等' };

/** 操作單：照規則每天要買什麼、賣什麼，以及一份從空手開始的模擬持股 */
@Component({
  selector: 'app-plan',
  standalone: true,
  imports: [DecimalPipe, BackToTopComponent, CollapsibleComponent, PageHeaderComponent, StockLinkComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './plan.component.html',
})
export class PlanComponent {
  readonly rules = PLAN_RULES;
  readonly excludedNames = PLAN_RULES.excluded.map((s) => s.name).join('、');
  readonly longTerm = LONG_TERM;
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

  /** 下個交易日開盤要賣、要買的 */
  readonly sells = computed(() => this.data()?.holdings.filter((h) => h.exitReason) ?? []);
  readonly buys = computed(() => this.data()?.candidates.filter((c) => c.action === 'BUY') ?? []);

  readonly closedPageSize = 20;
  readonly closedLimit = signal(this.closedPageSize);

  signed(value: number): string {
    return value > 0 ? '+' : '';
  }

  tone(value: number): string {
    return value > 0 ? 'price-up' : value < 0 ? 'price-down' : '';
  }
}
