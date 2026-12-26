import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { freshnessNote, isChipStale } from '../../@service/data-freshness';
import { PLAN_RULES, PLAN_SIZING } from '../../@service/plan-rules';
import { nextTradingDay, shortDate } from '../../@service/trading-days';
import { PRICE_WARNING } from '../../@service/triple-signal';
import { yearRows } from '../../@service/year-rows';
import { BackToTopComponent } from '../../shared/back-to-top.component';
import { CollapsibleComponent } from '../../shared/collapsible.component';
import { MonthHeatmapComponent } from '../../shared/month-heatmap.component';
import { PageHeaderComponent } from '../../shared/page-header.component';
import { CHIP_NAMES, IMPULSE_VALUES, RULE_VALUES, chipDetail, chipTone, priceTone, signed, warningText } from '../../shared/plan-text';
import { LONG_TERM_MARKET, ScoreCardComponent } from '../../shared/score-card.component';
import { StockLinkComponent } from '../../shared/stock-link.component';
import { TableScrollComponent } from '../../shared/table-scroll.component';
import type { PlanCandidate, PlanData, PlanHolding, PlanTradeReason } from '../../models/plan.model';
import type { Score } from '../../models/score.model';

/** 長期驗證成績：上市電子股 2008～2026 年，2026/12/26 用證交所公布的股價算的固定數字，不會每天更新；全部用同樣較高的滑價 */
const LONG_TERM = [
  { name: '操作單（這一頁）', annual: '+25.7%', drawdown: '-19%', isMine: true },
  { name: '操作單，不做急跌反彈單', annual: '+24.5%', drawdown: '-19%', isMine: false },
  { name: '操作單，跌破隔天就賣、不看警訊', annual: '+22.4%', drawdown: '-22%', isMine: false },
  { name: '操作單，不看籌碼', annual: '+23.5%', drawdown: '-22%', isMine: false },
  { name: '操作單，連電信三雄也買', annual: '+24.9%', drawdown: '-17%', isMine: false },
  { name: '台股雷達三條件', annual: '+18.0%', drawdown: '-21%', isMine: false },
  { name: '台股雷達三條件，只買日均成交額 3 千萬以上', annual: '+15.4%', drawdown: '-22%', isMine: false },
  { name: '大盤（0050）', annual: LONG_TERM_MARKET.marketAnnual, drawdown: LONG_TERM_MARKET.marketDrawdown, isMine: false },
];

/**
 * 估計以後的成績用這組：定案的規則是看過這段歷史才挑的，直接拿來用會太高。
 * 規則要不要用、數字用多少都隨機挑，取 sets 組的中間值；2026/12/27 由沒看過這套程式的審查者獨立算的（18.4%、-24.7%）
 * numbersOnly 只隨機調整數字；withoutBoom 只看 2008～2021 年，沒有 2022 年以後的大漲
 */
const EXPECTED = {
  annual: '+18%',
  drawdown: '-25%',
  sets: 600,
  numbersOnly: '+21%、-20%',
  withoutBoom: { annual: '+14%', drawdown: '-23%', marketAnnual: '+10%', marketDrawdown: '-52%' } satisfies Score,
};

/** 下單晚了、漏了，會差多少；算法和 plan-text.ts 的 RULE_VALUES 一樣，改規則時要一起重算 */
const LATE_VALUES = [
  { name: '買單晚 1 天', annual: -0.1, drawdown: -0.2 },
  { name: '買單、賣單都晚 1 天', annual: -0.7, drawdown: 0.9 },
  { name: '賣單拖到收盤才賣', annual: -1.8, drawdown: 1.7 },
  { name: '漏掉三成的買單', annual: -0.7, drawdown: 0.4 },
  { name: '每檔買一樣多，不照建議資金', annual: -0.6, drawdown: 0.5 },
];

/** 年化差最多的排最上面 */
const biggestFirst = <T extends { annual: number }>(rows: T[]) => [...rows].sort((a, b) => a.annual - b.annual);

/** 1234.5 → 1,234.5 */
const comma = (value: number) => value.toLocaleString('en-US');

/** 最差會遇到什麼：同一份 19 年回測，改規則時要一起重算 */
const WORST = { months: 17, period: '2017/11～2019/04', losingYears: 3, years: 19, worst12Months: '-13%', losingStreak: 11, worstDay: '-8.0%', worstDrawdown: '-24%', worstTrade: '-28%' };

const EXIT_REASONS: Record<PlanTradeReason, string> = { STOP: '停損', TRAILING: '從高點回落', MARKET: '大盤弱，先賣賠錢的', REBOUND: '反彈單抱滿', DELISTED: '下市' };
const ACTIONS: Record<PlanCandidate['action'], string> = { BUY: '買進', HOLDING: '已持有', WAIT: '先等' };

/** 操作單：照規則每天要買什麼、賣什麼，以及一份從空手開始的模擬持股 */
@Component({
  selector: 'app-plan',
  standalone: true,
  imports: [DecimalPipe, NgTemplateOutlet, RouterLink, BackToTopComponent, CollapsibleComponent, MonthHeatmapComponent, PageHeaderComponent, ScoreCardComponent, StockLinkComponent, TableScrollComponent],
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
  readonly chipDetail = chipDetail;
  readonly chipTone = chipTone;
  readonly warningText = warningText;
  readonly signed = signed;
  readonly tone = priceTone;
  readonly sizing = PLAN_SIZING;
  /** 一份占總資金幾 % */
  readonly unitPercent = 100 / PLAN_RULES.slots;
  readonly longTerm = LONG_TERM;
  readonly expected = EXPECTED;
  readonly expectedScore: Score = { annual: EXPECTED.annual, drawdown: EXPECTED.drawdown, ...LONG_TERM_MARKET };
  readonly ruleValues = biggestFirst(Object.values(RULE_VALUES));
  readonly lateValues = biggestFirst(LATE_VALUES);
  readonly impulseValues = biggestFirst(Object.values(IMPULSE_VALUES));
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

  /** 這份操作單是給哪天用的，例如「12/28（一）」 */
  actionDay({ dataDate }: PlanData): string {
    return shortDate(nextTradingDay(dataDate));
  }

  /** 下個交易日剛好是這檔的除權息日 */
  isExDay({ dataDate }: PlanData, { exDate }: Pick<PlanHolding, 'exDate'>): boolean {
    return exDate === nextTradingDay(dataDate);
  }

  /** 籌碼資料太久沒更新 */
  readonly isChipStale = computed(() => {
    const plan = this.data();
    return !!plan && isChipStale(plan.chipDate ?? null, plan.dataDate);
  });

  /** 模擬持股，買進日新的在上面；同一天買的照原本的順序 */
  readonly holdings = computed(() => [...(this.data()?.holdings ?? [])].sort((a, b) => b.entryDate.localeCompare(a.entryDate)));

  /** 從模擬起點到現在的成績，和同期 0050 */
  simulated({ stats, marketStats }: PlanData): Score {
    const text = (value: number) => `${signed(value)}${value.toFixed(1)}%`;
    return { annual: text(stats.annualPercent), drawdown: text(stats.maxDrawdownPercent), marketAnnual: text(marketStats.annualPercent), marketDrawdown: text(marketStats.maxDrawdownPercent) };
  }

  /** 一般持股的勝率：反彈單抱 5 天就賣、勝率特別高，合在一起會高估；沒做過反彈單就不用分開寫 */
  readonly regularWinRate = computed(() => {
    const closed = this.data()?.closed ?? [];
    const regular = closed.filter((t) => t.exitReason !== 'REBOUND');
    return regular.length && regular.length < closed.length ? (regular.filter((t) => t.returnPercent > 0).length / regular.length) * 100 : null;
  });

  /** 每月報酬；舊資料沒有就不顯示 */
  readonly years = computed(() => yearRows(this.data()?.months ?? []));
  /** 賺最多的那一年，用來說明模擬成績為什麼特別高 */
  readonly bestYear = computed(() => [...this.years()].sort((a, b) => b.total - a.total)[0]);

  /** 下個交易日開盤要賣、要買的 */
  readonly sells = computed(() => this.data()?.holdings.filter((h) => h.exitReason) ?? []);
  readonly buys = computed(() => this.data()?.candidates.filter((c) => c.action === 'BUY') ?? []);
  /** 已經跌破出場價，還在等收紅 */
  readonly waits = computed(() => this.data()?.holdings.filter((h) => this.isWaiting(h)) ?? []);

  /** 急跌反彈單：下個交易日開盤要賣、要買的 */
  readonly reboundSells = computed(() => this.data()?.rebound?.holdings.filter((h) => h.isLeaving) ?? []);
  /** 網站漏了幾天沒更新，該賣的那天沒有公布：模擬已經賣掉了，還抱著的人要補賣。買單也沒公布過的，不會有人抱著 */
  readonly lateSells = computed(() => this.data()?.closed.filter((t) => t.lateExit === this.data()!.dataDate && !t.isUnpublished) ?? []);
  readonly reboundBuys = computed(() => this.data()?.rebound?.candidates.filter((c) => c.action === 'BUY') ?? []);
  readonly isIdle = computed(() => [this.lateSells(), this.sells(), this.waits(), this.buys(), this.reboundSells(), this.reboundBuys()].every((list) => !list.length));

  /** 以前的資料被修正，出場價和之前公布的不同；平常是空的 */
  readonly changedStops = computed(() => new Map((this.data()?.book?.changed ?? []).map((c) => [c.code, c])));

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

  /** 還沒跌破，但出場價今天因為警訊或籌碼轉弱，提高到比收盤還高；明天收盤還在下面才開始等收紅 */
  isJustRaised(h: PlanHolding): boolean {
    return !h.exitReason && !this.isWaiting(h) && h.lastPrice <= h.stopPrice;
  }

  /** 這檔從最高點回落幾 % 就賣 */
  trailingPercent(h: PlanHolding): number {
    return h.chip?.trailingPercent ?? this.rules.trailingPercent;
  }

  /** 最高收盤價要乘多少，例如回落 15% 是 0.85 */
  trailingRate(h: PlanHolding): number {
    return (100 - this.trailingPercent(h)) / 100;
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
}
