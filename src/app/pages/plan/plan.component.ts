import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of } from 'rxjs';
import { freshnessNote, isChipStale } from '../../@service/data-freshness';
import { PLAN_RULES, PLAN_SIZING } from '../../@service/plan-rules';
import { PRICE_WARNING } from '../../@service/triple-signal';
import { BackToTopComponent } from '../../shared/back-to-top.component';
import { CollapsibleComponent } from '../../shared/collapsible.component';
import { PageHeaderComponent } from '../../shared/page-header.component';
import { StockLinkComponent } from '../../shared/stock-link.component';
import type { ChipState, PlanCandidate, PlanChip, PlanData, PlanHolding, PlanTradeReason, PlanWarning } from '../../models/plan.model';

/** 長期驗證成績：2026/12/24 用上市電子股 19 年股價算的固定數字，不會每天更新；全部用同樣較高的滑價 */
const LONG_TERM = [
  { name: '操作單（這一頁）', annual: '+27.0%', drawdown: '-19%', isMine: true },
  { name: '操作單，不做急跌反彈單', annual: '+25.5%', drawdown: '-19%', isMine: false },
  { name: '操作單，跌破隔天就賣、不看警訊', annual: '+23.3%', drawdown: '-19%', isMine: false },
  { name: '操作單，不看籌碼', annual: '+24.7%', drawdown: '-21%', isMine: false },
  { name: '操作單，連電信三雄也買', annual: '+26.3%', drawdown: '-16%', isMine: false },
  { name: '台股雷達三條件', annual: '+18.3%', drawdown: '-19%', isMine: false },
  { name: '台股雷達三條件，只買日均成交額 3 千萬以上', annual: '+16.7%', drawdown: '-21%', isMine: false },
  { name: '大盤（0050，2010 年前用加權指數）', annual: '+12.8%', drawdown: '-56%', isMine: false },
];

/**
 * 估計以後的成績用這組：定案的數字有一部分是挑出來的，所以把 27 個數字同時隨機調整約 25%，取 240 組的中間值
 * previous 是 2026/12/23 以前的版本，用同樣的方法算
 */
const EXPECTED = { annual: '+24%', drawdown: '-19%', previous: '+20%、-23%', sets: 240 };

/** 每條規則有多少用：拿掉它，年化少幾 %、最大回撤多幾 %；60 組隨機數字的平均，改規則時要一起重算 */
const RULE_VALUES = [
  { name: '挑波動小的（改成隨機挑）', annual: -4.4, drawdown: 5.2 },
  { name: '看大盤季線（季線下也買）', annual: -2.5, drawdown: 9.5 },
  { name: '籌碼偏強放寬停利、多買一點', annual: -1.6, drawdown: -0.5 },
  { name: '等收紅再賣', annual: -1.6, drawdown: 1.8 },
  { name: '急跌反彈單', annual: -1.4, drawdown: 0 },
  { name: '四種警訊縮緊停利', annual: -1.2, drawdown: 1.4 },
  { name: '籌碼偏弱縮緊停利', annual: -0.9, drawdown: 0.5 },
  { name: '大盤弱時先賣賠錢的', annual: -0.6, drawdown: 0.6 },
  { name: '收盤買（改成開盤買）', annual: -0.3, drawdown: 0.3 },
  { name: '停損 10%', annual: -0.1, drawdown: 0.1 },
];

/** 下單晚了、漏了，會差多少；算法和 RULE_VALUES 一樣，改規則時要一起重算 */
const LATE_VALUES = [
  { name: '買單晚 1 天', annual: -0.2, drawdown: 0 },
  { name: '買單、賣單都晚 1 天', annual: -0.9, drawdown: 1 },
  { name: '賣單拖到收盤才賣', annual: -1.6, drawdown: 1.6 },
  { name: '漏掉三成的買單', annual: -0.8, drawdown: 0.5 },
  { name: '每檔買一樣多，不照建議資金', annual: -1, drawdown: 0.3 },
];

/** 忍不住自己改規則，會差多少；算法同上 */
const IMPULSE_VALUES = [
  { name: '漲 20% 就先賣', annual: -5.7, drawdown: -0.1 },
  { name: '大盤一天跌 3% 就全部賣掉', annual: -2.7, drawdown: 2 },
  { name: '跌破出場價不賣，再看 10 天', annual: -2.2, drawdown: 4.7 },
  { name: '10 天內賠 4 檔，就停買 10 天', annual: -0.6, drawdown: 1.1 },
  { name: '跌 5% 就加碼攤平', annual: -0.3, drawdown: 1.1 },
];

/** 1234.5 → 1,234.5 */
const comma = (value: number) => value.toLocaleString('en-US');

/** 最差會遇到什麼：同一份 19 年回測，改規則時要一起重算 */
const WORST = { months: 14, period: '2018/06～2019/08', losingYears: 2, years: 19, worst12Months: '-12%', losingStreak: 10, worstDay: '-8.1%', worstDrawdown: '-23%', worstTrade: '-28%' };

const EXIT_REASONS: Record<PlanTradeReason, string> = { STOP: '停損', TRAILING: '從高點回落', MARKET: '大盤弱，先賣賠錢的', REBOUND: '反彈單抱滿' };
const ACTIONS: Record<PlanCandidate['action'], string> = { BUY: '買進', HOLDING: '已持有', WAIT: '先等' };
const CHIP_NAMES: Record<ChipState, string> = { STRONG: '偏強', NORMAL: '普通', WEAK: '偏弱' };

/** 操作單：照規則每天要買什麼、賣什麼，以及一份從空手開始的模擬持股 */
@Component({
  selector: 'app-plan',
  standalone: true,
  imports: [DecimalPipe, NgTemplateOutlet, BackToTopComponent, CollapsibleComponent, PageHeaderComponent, StockLinkComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './plan.component.html',
  host: { '(document:visibilitychange)': 'refreshNow()' },
})
export class PlanComponent {
  readonly rules = PLAN_RULES;
  readonly priceWarning = PRICE_WARNING;
  readonly excludedNames = PLAN_RULES.excluded.map((s) => s.name).join('、');
  readonly stopLossRate = (100 - PLAN_RULES.stopLossPercent) / 100;
  readonly chipNames = CHIP_NAMES;
  readonly sizing = PLAN_SIZING;
  /** 一份占總資金幾 % */
  readonly unitPercent = 100 / PLAN_RULES.slots;
  readonly longTerm = LONG_TERM;
  readonly expected = EXPECTED;
  readonly ruleValues = RULE_VALUES;
  readonly lateValues = LATE_VALUES;
  readonly impulseValues = IMPULSE_VALUES;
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

  /** 籌碼資料太久沒更新 */
  readonly isChipStale = computed(() => {
    const plan = this.data();
    return !!plan && isChipStale(plan.chipDate ?? null, plan.dataDate);
  });

  /** 下個交易日開盤要賣、要買的 */
  readonly sells = computed(() => this.data()?.holdings.filter((h) => h.exitReason) ?? []);
  readonly buys = computed(() => this.data()?.candidates.filter((c) => c.action === 'BUY') ?? []);
  /** 已經跌破出場價，還在等收紅 */
  readonly waits = computed(() => this.data()?.holdings.filter((h) => this.isWaiting(h)) ?? []);

  /** 急跌反彈單：下個交易日開盤要賣、要買的 */
  readonly reboundSells = computed(() => this.data()?.rebound?.holdings.filter((h) => h.isLeaving) ?? []);
  readonly reboundBuys = computed(() => this.data()?.rebound?.candidates.filter((c) => c.action === 'BUY') ?? []);
  readonly isIdle = computed(() => [this.sells(), this.waits(), this.buys(), this.reboundSells(), this.reboundBuys()].every((list) => !list.length));

  readonly closedPageSize = 20;
  readonly closedLimit = signal(this.closedPageSize);

  refreshNow(): void {
    this.now.set(new Date());
  }

  /** 大盤在季線下：第幾天、滿幾天時要做什麼；在季線上或舊資料是空的 */
  marketNote({ belowDays = 0 }: PlanData['market']): string {
    const limit = this.rules.marketExitDays;
    if (!belowDays) return '';
    const next = belowDays < limit ? `滿 ${limit} 天那天，還在賠錢的會賣掉。` : '';
    return `已經連續 ${belowDays} 個交易日在季線下。${next}`;
  }

  /** 最上面的大標題：今天能不能買 */
  headline({ market, rebound }: PlanData): string {
    const canBuy = market.isUp ? '大盤在季線上，可以買新股' : '大盤在季線下，先不買新股';
    if (!rebound?.isActive) return canBuy;
    return market.isUp ? `${canBuy}，另外有急跌反彈單` : '大盤急跌，只買反彈單';
  }

  /** 用一檔股票示範建議資金怎麼算 */
  sizingExample(c: PlanCandidate): string {
    const { baseVolatility, min, max } = this.sizing;
    const units = baseVolatility / c.volatility;
    const limit = units > max ? `，超過上限，改成 ${max} 份` : units < min ? `，低於下限，改成 ${min} 份` : '';
    const chip = c.chip?.state === 'STRONG' ? `，籌碼偏強再乘 ${this.rules.chip.strongSize}` : '';
    return `${baseVolatility} ÷ ${c.volatility} ＝ ${units.toFixed(2)} 份${limit}${chip}，所以是總資金的 ${c.weightPercent}%`;
  }

  /** 已經跌破出場價，還在等收紅；舊資料沒有這個欄位 */
  isWaiting(h: PlanHolding): boolean {
    return typeof h.waitedDays === 'number';
  }

  /** 這檔從最高點回落幾 % 就賣 */
  trailingPercent(h: PlanHolding): number {
    return h.chip?.trailingPercent ?? this.rules.trailingPercent;
  }

  /** 最高收盤價要乘多少，例如回落 15% 是 0.85 */
  trailingRate(h: PlanHolding): number {
    return (100 - this.trailingPercent(h)) / 100;
  }

  /** 籌碼的數字，例如「法人 +4.3%、融資 2.1%」；沒資料的不列 */
  chipDetail({ flowPercent, marginPercent }: PlanChip): string {
    const flow = flowPercent === null ? [] : [`法人 ${this.signed(flowPercent)}${flowPercent}%`];
    const margin = marginPercent === null ? [] : [`融資 ${marginPercent}%`];
    return [...flow, ...margin].join('、') || '沒有資料';
  }

  /** 警訊的簡短說明，例如「營收年減 12%」「12/18 爆量見頂」 */
  warningText({ type, percent = 0, date = '' }: PlanWarning): string {
    return {
      REVENUE: `營收年減 ${Math.abs(percent)}%`,
      FAR: `比季線高 ${Math.round(percent)}%`,
      CLIMAX: `${date.slice(5)} 爆量見頂`,
      PLUNGE: `${date.slice(5)} 爆量長黑`,
    }[type];
  }

  chipTone(state: ChipState): string {
    return { STRONG: 'bg-[#fbe9e6] text-[#b82e1f]', NORMAL: 'bg-[#f3eeed] text-body', WEAK: 'bg-[#e3f1ea] text-[#1d6b47]' }[state];
  }

  /** 出場價是怎麼算出來的 */
  basis(h: PlanHolding): string {
    if (h.stopBasis === 'KEPT') return '之前提高到這裡，只升不降';
    if (h.stopBasis === 'TRAILING') return `最高收盤價 ${comma(h.highPrice)} × ${this.trailingRate(h)}`;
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
