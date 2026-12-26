import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, input, ChangeDetectionStrategy } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { monthlyStats, reportMonthlyReturns, strategyStats } from '../../@service/portfolio';
import { ReportService } from '../../@service/report.service';
import { CollapsibleComponent } from '../../shared/collapsible.component';
import { LONG_TERM } from '../quant/strategies';
import type { TradeSide } from '../../models/backtest.model';
import type { CompareStrategyRow, StrategyCompareData, StrategyKey } from '../../models/portfolio.model';

/** 策略名稱與進場條件，算法在 scripts/indicator-strategies.mjs */
const STRATEGIES: Record<StrategyKey, { name: string } & Record<TradeSide, string>> = {
  triple: {
    name: '台股雷達',
    LONG: '三條件起漲＋離一年高點 5% 以內',
    SHORT: '三條件起跌＋離一年低點 10% 以內',
  },
  'ma-cross': { name: '均線交叉', LONG: '20 日線往上穿過 60 日線', SHORT: '20 日線往下穿過 60 日線' },
  breakout: { name: '20 日突破', LONG: '收盤突破前 20 日最高價', SHORT: '收盤跌破前 20 日最低價' },
  kd: { name: 'KD 交叉', LONG: 'K 在 30 以下黃金交叉', SHORT: 'K 在 70 以上死亡交叉' },
  rsi: { name: 'RSI 反轉', LONG: 'RSI(14) 從 30 以下回升', SHORT: 'RSI(14) 從 70 以上回落' },
};

/** 台股雷達和常見技術指標策略、0050、SURGE PRO 的同期成績對照 */
@Component({
  selector: 'app-strategy-compare',
  standalone: true,
  imports: [DecimalPipe, CollapsibleComponent],
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './strategy-compare.component.html',
})
export class StrategyCompareComponent {
  data = input.required<StrategyCompareData>();
  side = input.required<TradeSide>();

  readonly sideLabel = computed(() => (this.side() === 'SHORT' ? '作空' : '作多'));

  /** undefined＝載入中、null＝失敗。只讀 SURGE PRO 的報表，不改它的策略 */
  readonly surgeReport = toSignal(
    inject(ReportService).load('quant/report_surge_pro.html').pipe(catchError(() => of(null))),
  );
  private readonly surge = computed(() => {
    const report = this.surgeReport();
    return report ? reportMonthlyReturns(report, this.data().months) : null;
  });
  readonly surgeMissing = computed(() => this.surgeReport() !== undefined && !this.surge());

  /** 指標策略，平均每筆報酬高的排前面 */
  readonly strategyRows = computed<CompareStrategyRow[]>(() =>
    this.data()
      .strategies.map(({ key, results }) => {
        const result = results[this.side()];
        return {
          name: STRATEGIES[key].name,
          hint: STRATEGIES[key][this.side()],
          averagePercent: result.averagePercent,
          annualRange: result.annualRange,
          isMine: key === 'triple',
          ...strategyStats(result),
        };
      })
      .sort((a, b) => b.averagePercent - a.averagePercent),
  );

  /** 不是同一套規則，只當參考 */
  readonly referenceRows = computed<CompareStrategyRow[]>(() => {
    const surge = this.surge();
    const row = (name: string, hint: string, returns: number[]): CompareStrategyRow => ({
      name,
      hint,
      averagePercent: null,
      annualRange: null,
      isMine: false,
      ...monthlyStats(returns),
    });
    return [
      row('0050 買進持有', '含股利，未扣成本', this.data().market),
      ...(surge ? [row('SURGE PRO', `只作多；名單是 2026 年才挑的，成績偏高。2008～2026 年只有約 ${LONG_TERM['surge-pro'].expected.annual}`, surge)] : []),
    ];
  });

  readonly mine = computed(() => this.strategyRows().find((r) => r.isMine)!);
  readonly myRank = computed(() => this.strategyRows().findIndex((r) => r.isMine) + 1);

  /** 標題旁的一句話，收合時也看得到重點 */
  readonly note = computed(() => {
    const percent = (value: number) => `${this.signed(value)}${value.toFixed(1)}%`;
    const [market] = this.referenceRows();
    return `年化 ${percent(this.mine().annualPercent)}，同期 0050 ${percent(market.annualPercent)}`;
  });

  signed(value: number): string {
    return value > 0 ? '+' : '';
  }

  tone(value: number): string {
    return value > 0 ? 'price-up' : value < 0 ? 'price-down' : '';
  }
}
