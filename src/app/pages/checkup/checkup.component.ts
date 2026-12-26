import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { MARKET_LATE_DAYS } from '../../@service/checkup';
import { CheckupService } from '../../@service/checkup.service';
import { freshnessNote } from '../../@service/data-freshness';
import { PLAN_RULES } from '../../@service/plan-rules';
import { StockInfoService } from '../../@service/stock-info.service';
import { findStock, suggestStocks } from '../../@service/stock-search';
import { nextTradingDay, shortDate } from '../../@service/trading-days';
import { isCommonStock } from '../../@service/triple-signal';
import { BackToTopComponent } from '../../shared/back-to-top.component';
import { PageHeaderComponent } from '../../shared/page-header.component';
import { CHIP_NAMES, chipDetail, priceTone, signed, warningText } from '../../shared/plan-text';
import { StockLinkComponent } from '../../shared/stock-link.component';
import { CheckupGuideComponent } from './checkup-guide.component';
import type { CheckItem, CheckStatus, CheckupEntry, CheckupInput, CheckupResult, CheckupShareChange, CheckupVerdict } from '../../models/checkup.model';
import type { FreshnessNote } from '../../models/plan.model';

const STORAGE_KEY = 'stockie_checkup_v1';
/** 離開網頁超過這麼久再回來，就用最新資料重新檢查 */
const RECHECK_MS = 10 * 60 * 1000;
const MAX_REQUESTS = 4; // 同時檢查幾檔，庫存很多時才不會一次送出太多請求
const NEAR_PERCENT = 3; // 離出場價剩幾 % 以內，提醒隔天再看

const VERDICTS: Record<CheckupVerdict, { label: string; tone: string; border: string }> = {
  HOLD: { label: '續抱', tone: 'bg-[#4a1c1c]', border: 'border-[#e8dedd]' },
  WAIT: { label: '準備賣，等收紅', tone: 'bg-[#8a5a00]', border: 'border-amber-300' },
  SELL: { label: '下個交易日開盤賣', tone: 'bg-[#1d6b47]', border: 'border-[#1d6b47]' },
  OVERDUE: { label: '早就該賣，下個交易日開盤賣', tone: 'bg-[#1d6b47]', border: 'border-[#1d6b47]' },
};
/** 「最近幾天的結論」用的短名稱 */
const SHORT_VERDICTS: Record<CheckupVerdict, string> = { HOLD: '續抱', WAIT: '等收紅', SELL: '隔天開盤賣', OVERDUE: '早就該賣' };
const CHECK_STATUSES: Record<CheckStatus, { label: string; tone: string }> = {
  OK: { label: '沒事', tone: 'bg-[#f3eeed] text-body' },
  NOTE: { label: '留意', tone: 'bg-amber-100 text-amber-900' },
  BAD: { label: '出場', tone: 'bg-[#1d6b47] text-white' },
  NONE: { label: '沒資料', tone: 'bg-white text-dim border border-[#e4d8d6]' },
};

/** 要先處理的排前面 */
const URGENCY: CheckupVerdict[] = ['SELL', 'OVERDUE', 'WAIT', 'HOLD'];

const comma = (value: number) => value.toLocaleString('en-US');

/** 持股健檢：輸入自己的庫存，照操作單的規則看該續抱還是賣 */
@Component({
  selector: 'app-checkup',
  standalone: true,
  imports: [DatePipe, DecimalPipe, FormsModule, RouterLink, BackToTopComponent, CheckupGuideComponent, PageHeaderComponent, StockLinkComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './checkup.component.html',
  styles: `
    .checkup-input {
      margin-top: 0.25rem;
      display: block;
      height: 2.625rem;
      width: 100%;
      border: 1px solid #d9c9c6;
      border-radius: 0.375rem;
      background: #fff;
      padding: 0 0.75rem;
      font-size: 1rem; /* 小於 16px 時，iPhone 點輸入框會自動放大畫面 */
      outline: none;
    }
    .checkup-input:hover,
    .checkup-input:focus {
      border-color: #4a1c1c;
    }
    .checkup-input[aria-invalid='true'] {
      border-color: #b82e1f;
    }
    .checkup-error {
      margin-top: 0.25rem;
      font-size: 0.8125rem;
      font-weight: 700;
      color: #b02a1a;
    }
    .checkup-error:empty {
      display: none;
    }
  `,
  host: { '(document:visibilitychange)': 'recheckIfOld()' },
})
export class CheckupComponent {
  private readonly checkup = inject(CheckupService);
  private readonly stocks$ = inject(StockInfoService).stocks$;
  private readonly stocks = toSignal(this.stocks$);

  readonly rules = PLAN_RULES;
  readonly marketLateDays = MARKET_LATE_DAYS;
  readonly verdicts = VERDICTS;
  readonly shortVerdicts = SHORT_VERDICTS;
  readonly checkStatuses = CHECK_STATUSES;
  readonly signed = signed;
  readonly tone = priceTone;
  /** YYYY-MM-DD；網頁放到隔天也要對 */
  get today(): string {
    return new Date().toLocaleDateString('sv-SE');
  }

  // 表單
  readonly stockText = signal('');
  readonly price = signal<number | null>(null);
  readonly shares = signal<number | null>(null);
  readonly date = signal(''); // YYYY-MM-DD，沒填是空的
  /** 送出時才檢查，改了欄位就清掉那一欄的提醒 */
  readonly errors = signal<{ stock?: string; price?: string; shares?: string; date?: string }>({});

  /** 打字時列出符合的股票 */
  readonly suggestions = computed(() => suggestStocks(this.stockText(), this.stocks() ?? new Map()));

  /** 新加入的在最前面 */
  readonly entries = signal<CheckupEntry[]>(this.load().map((input) => ({ input, result: null, error: '' })));
  readonly checkedAt = signal(new Date());

  /** 該賣的排前面；還有沒檢查完的就先不排，卡片才不會一直換位置 */
  readonly sortedEntries = computed(() => {
    const list = this.entries();
    if (list.some((e) => !e.result && !e.error)) return list;
    const order = (e: CheckupEntry) => (e.result ? URGENCY.indexOf(e.result.verdict) : URGENCY.length);
    return [...list].sort((a, b) => order(a) - order(b));
  });

  readonly summary = computed(() => {
    const results = this.entries().flatMap((e) => (e.result ? [e.result] : []));
    const count = (...verdicts: CheckupVerdict[]) => results.filter((r) => verdicts.includes(r.verdict)).length;
    return {
      total: results.length,
      sell: count('SELL', 'OVERDUE'),
      wait: count('WAIT'),
      hold: count('HOLD'),
      profit: results.reduce((sum, r) => sum + r.profit.amount, 0),
    };
  });

  constructor() {
    this.recheckAll();
  }

  async submit(): Promise<void> {
    // 名稱清單可能還沒讀完，先等它
    const stock = findStock(this.stockText(), await firstValueFrom(this.stocks$));
    const [price, shares] = [this.price(), this.shares()];
    const errors = {
      ...(typeof stock === 'string' && { stock }),
      ...(!(price && price > 0) && { price: '請輸入均價，例如 168.5' }),
      ...(!(shares && shares > 0 && Number.isInteger(shares)) && { shares: '請輸入股數，1 張是 1000 股' }),
      ...(this.date() > this.today && { date: '日期不能晚於今天' }),
    };
    this.errors.set(errors);
    if (typeof stock === 'string' || !price || !shares || Object.keys(errors).length) return;

    const { code, name, market } = stock;
    const input: CheckupInput = { code, name, market, price, shares, date: this.date().replaceAll('-', '/') || null };
    // 同一檔再輸入一次，就換成新的
    this.entries.update((list) => [{ input, result: null, error: '' }, ...list.filter((e) => e.input.code !== code)]);
    this.save();
    this.clearForm();
    await this.run(input);
    // 表單在上面、結果在下面，手機要捲過去才看得到；等畫面更新完再捲
    setTimeout(() => document.getElementById(`checkup-${code}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  /** 修改欄位時清掉那一欄的提醒 */
  clearError(key: 'stock' | 'price' | 'shares' | 'date'): void {
    this.errors.update((errors) => ({ ...errors, [key]: undefined }));
  }

  edit({ input }: CheckupEntry): void {
    this.stockText.set(`${input.code} ${input.name}`.trim());
    this.price.set(input.price);
    this.shares.set(input.shares);
    this.date.set(input.date?.replaceAll('/', '-') ?? '');
    this.errors.set({});
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  remove({ input }: CheckupEntry): void {
    this.entries.update((list) => list.filter((e) => e.input.code !== input.code));
    this.save();
  }

  /** 自動判斷錯了：均價其實是配股、減資、分割「之後」（或之前）的，換另一種重算 */
  async switchBasis({ input }: CheckupEntry, { basis, date }: CheckupShareChange): Promise<void> {
    const next: CheckupInput = { ...input, basis: { kind: basis === 'BEFORE' ? 'AFTER' : 'BEFORE', date } };
    this.entries.update((list) => list.map((e) => (e.input === input ? { ...e, input: next } : e)));
    this.save();
    await this.run(next);
  }

  /** 上櫃轉上市的，存下來的市場已經不對，會一直抓不到股價 */
  private async refreshMarkets(): Promise<void> {
    const stocks = await firstValueFrom(this.stocks$);
    const marketOf = ({ code, market }: CheckupInput) => stocks.get(code)?.market || market;
    this.entries.update((list) => list.map((e) => (marketOf(e.input) === e.input.market ? e : { ...e, input: { ...e.input, market: marketOf(e.input) } })));
    this.save();
  }

  /** 全部用最新資料重新檢查 */
  async recheckAll(): Promise<void> {
    this.checkedAt.set(new Date());
    if (this.entries().length) await this.refreshMarkets().catch(() => {}); // 名稱清單讀不到就照原本的
    const queue = this.entries().map((e) => e.input);
    const worker = async () => {
      for (let input = queue.shift(); input; input = queue.shift()) await this.run(input);
    };
    await Promise.all(Array.from({ length: MAX_REQUESTS }, worker));
  }

  recheckIfOld(): void {
    if (document.visibilityState === 'visible' && Date.now() - this.checkedAt().getTime() > RECHECK_MS) this.recheckAll();
  }

  private async run(input: CheckupInput): Promise<void> {
    const outcome = await this.checkup.check(input).catch(() => '檢查時發生問題，請稍後再試。');
    const update = typeof outcome === 'string' ? { result: null, error: outcome } : { result: outcome, error: '' };
    // 等資料時可能已經被改掉或移除，只更新還是同一筆的
    this.entries.update((list) => list.map((e) => (e.input === input ? { ...e, ...update } : e)));
  }

  /** 買進後配股、減資、分割過的，說明均價怎麼換算 */
  shareNote({ price, shares }: CheckupInput, c: CheckupShareChange): string {
    const refund = c.refund ? `，每股退還 ${comma(c.refund)} 元（已經從均價扣掉）` : '';
    const what = `${c.date} 配股、減資或分割過，買進時的 1 股是現在的 ${comma(c.count)} 股${refund}。`;
    return c.basis === 'BEFORE'
      ? `${what}你輸入的 ${comma(price)} 元、${comma(shares)} 股是原本的數字，已經換算成約 ${comma(c.price)} 元、${comma(c.shares)} 股來算。`
      : `${what}你輸入的 ${comma(price)} 元、${comma(shares)} 股看起來已經是換算過的，直接拿來算。`;
  }

  /** 為什麼是這個結論 */
  reason(r: CheckupResult): string {
    const stop = comma(r.stopPrice);
    const breachPrice = comma(r.breachPrice ?? r.stopPrice);
    if (this.isJustRaised(r)) return `今天出現警訊或籌碼轉弱，出場價剛提高到 ${stop}，比收盤 ${comma(r.lastPrice)} 高。今天先不動作；下個交易日收盤沒有漲回 ${stop} 上面，就開始等收紅再賣。`;
    if (r.verdict === 'HOLD') return `收盤 ${comma(r.lastPrice)}，在出場價 ${stop} 上面，還有 ${r.bufferPercent}% 的空間。${r.bufferPercent < NEAR_PERCENT ? '很接近了，下個交易日收盤後再看一次。' : ''}`;
    if (r.verdict === 'WAIT') {
      if (!r.waitedDays) return `收盤 ${comma(r.lastPrice)}，跌到出場價 ${breachPrice}。先等收紅再賣，最多等 ${this.rules.exitWaitDays} 天。`;
      const isBack = r.lastPrice > r.stopPrice ? `最新收盤 ${comma(r.lastPrice)} 回到出場價上面，但還沒收紅，照規則一樣要賣。` : '';
      return `${r.breachDate} 收盤跌到出場價 ${breachPrice}，在等收紅再賣：等了 ${r.waitedDays} 天，最多 ${this.rules.exitWaitDays} 天。${isBack}`;
    }
    // 等收紅的這幾天股價可能又漲回來，所以要說是哪天跌到的
    const on = r.breachDate ? `${r.breachDate} 收盤` : '';
    const why = {
      STOP: `${on}比均價低 ${this.rules.stopLossPercent}% 以上`,
      TRAILING: `${on}從最高收盤價 ${comma(r.highPrice)} 回落太多，跌到出場價 ${breachPrice}`,
      MARKET: `大盤在季線下滿 ${this.rules.marketExitDays} 天，這檔還在賠錢`,
    }[r.exitReason!];
    if (r.verdict === 'SELL') return `${why}${r.exitReason === 'MARKET' ? '' : '，也等到收紅或等滿天數了'}。`;
    return `${why}。${r.signalDate} 收盤後就該賣了，${r.exitReason === 'MARKET' ? '現在還在賠，大盤也還沒站回季線' : `到現在還在出場價 ${stop} 下面`}。`;
  }

  /** 還沒跌破，但出場價今天提高到比收盤還高；明天收盤還在下面才開始等收紅 */
  isJustRaised(r: CheckupResult): boolean {
    return r.verdict === 'HOLD' && r.lastPrice <= r.stopPrice;
  }

  /** 五項檢查的結果和這檔的數字 */
  checks(input: CheckupInput, r: CheckupResult): CheckItem[] {
    const { stopLossPercent, marketExitDays, warning } = this.rules;
    // 在等收紅或該賣的，最新收盤可能已經回到上面；還是算碰到了，才不會和結論相反
    const isLossHit = r.lastPrice <= r.lossPrice || r.exitReason === 'STOP';
    const isTrailingHit = r.exitReason === 'TRAILING' || r.lastPrice <= r.highPrice * (1 - r.chip.trailingPercent / 100) || (r.lastPrice <= r.stopPrice && r.stopBasis !== 'STOP');
    const isBack = r.lastPrice > r.lossPrice ? `${r.breachDate} 碰到過；最新收盤 ${comma(r.lastPrice)} 回到上面了` : `收盤 ${comma(r.lastPrice)}，已經碰到`;
    const drop = Math.max(0, (1 - r.lastPrice / r.highPrice) * 100).toFixed(1);
    // 配息、減資後，停損價會跟著調整，和「均價 × 0.9」不一樣
    const isAdjusted = Math.abs(r.lossPrice / (r.priceNow * (1 - stopLossPercent / 100)) - 1) > 0.005;
    const kept = r.stopBasis === 'KEPT' ? `，之前提高到 ${comma(r.stopPrice)}，只升不降` : '';
    return [
      {
        title: '停損',
        status: isLossHit ? 'BAD' : 'OK',
        detail: `比均價低 ${stopLossPercent}% 是 ${comma(r.lossPrice)}${isAdjusted ? '（已經扣掉配息或現金增資的影響）' : ''}，${isLossHit ? isBack : `收盤 ${comma(r.lastPrice)}，還在上面`}`,
      },
      {
        title: '停利',
        status: this.isJustRaised(r) ? 'NOTE' : isTrailingHit ? 'BAD' : 'OK',
        detail: `買進後最高收盤 ${comma(r.highPrice)}${r.hasDividend ? '（扣掉配息）' : ''}，現在回落 ${drop}%；回落 ${r.chip.trailingPercent}% 就準備賣${kept}${r.stopBasis === 'STOP' ? '；停損價比較高，先看停損' : ''}`,
      },
      {
        title: '籌碼',
        status: !r.hasChipData ? 'NONE' : r.chip.state === 'WEAK' ? 'NOTE' : 'OK',
        detail: r.hasChipData ? `${CHIP_NAMES[r.chip.state]}（${chipDetail(r.chip)}）` : '讀不到籌碼資料，當作普通',
      },
      {
        title: '警訊',
        status: r.warnings.length ? 'NOTE' : 'OK',
        detail: r.warnings.length ? `${r.warnings.map(warningText).join('、')}，停利已經縮緊 ${warning.tightenPercent}%` : r.hasRevenueData ? '營收轉弱、漲太多、爆量見頂、爆量長黑，都沒有' : '漲太多、爆量見頂、爆量長黑，都沒有（沒有營收資料）',
      },
      {
        title: '大盤',
        status: r.belowDays === null ? 'NONE' : r.exitReason === 'MARKET' ? 'BAD' : r.belowDays ? 'NOTE' : 'OK',
        detail: r.belowDays === null ? '讀不到大盤資料' : r.belowDays ? `0050 連續 ${r.belowDays} 個交易日在季線下${r.belowDays < marketExitDays ? `，滿 ${marketExitDays} 天那天還在賠就要賣` : ''}` : '0050 在季線上',
      },
    ];
  }

  /** 什麼情況下，結論會改變 */
  changes(r: CheckupResult): string[] {
    const stop = comma(r.stopPrice);
    const { exitWaitDays, marketExitDays } = this.rules;
    if (r.verdict === 'WAIT') {
      return ['哪天收盤高於開盤：隔天開盤賣', `再等 ${exitWaitDays - r.waitedDays} 個交易日還沒收紅：也是隔天開盤賣`];
    }
    if (r.exitReason === 'MARKET') return ['這檔漲回均價以上，或 0050 站回季線：重新算續抱'];
    // 等到收紅那天，收盤常常已經回到出場價上面；規則還是照賣，沒賣的才從隔天重新算
    if (r.verdict !== 'HOLD') return [r.lastPrice > r.stopPrice ? `規則是照賣。沒賣的話，下個交易日收盤還在 ${stop} 上面，就重新算續抱` : `收盤漲回 ${stop} 以上：重新算續抱`];
    const raise = (reason: string, price: number | null) =>
      price === null ? [] : [`${reason}：出場價提高到 ${comma(price)}${price >= r.lastPrice ? '，比現在的收盤高，會變成準備賣' : ''}`];
    const isNearMarketExit = !!r.belowDays && r.belowDays < marketExitDays && r.lastPrice < r.lossPrice / (1 - this.rules.stopLossPercent / 100);
    return [
      this.isJustRaised(r) ? `下個交易日收盤還在 ${stop} 以下：準備賣，等收紅` : `收盤跌到 ${stop}（再跌 ${r.bufferPercent}%）：準備賣，等收紅`,
      ...raise(`出現警訊（${r.hasRevenueData ? '營收轉弱、' : ''}漲太多、爆量）`, r.stopIfWarned),
      ...(r.hasChipData ? raise('籌碼轉成偏弱', r.stopIfWeak) : []),
      ...(isNearMarketExit ? [`0050 再 ${marketExitDays - r.belowDays!} 個交易日還在季線下，而且這檔還在賠：隔天開盤賣`] : []),
      `收盤超過 ${comma(r.highPrice)}（創新高）：出場價跟著提高`,
    ];
  }

  /** 結論裡的「下個交易日」是哪天，例如「12/28（一）」 */
  nextDay(r: CheckupResult): string {
    return shortDate(nextTradingDay(r.dataDate));
  }

  /** 資料是不是最新的提醒 */
  freshness(r: CheckupResult): FreshnessNote | null {
    return freshnessNote(r.dataDate, new Date(), '結論');
  }

  /** 滑鼠停在數字欄上捲動頁面時，瀏覽器會偷偷改掉數字，所以先離開欄位 */
  leaveField(event: Event): void {
    (event.target as HTMLInputElement).blur();
  }

  private clearForm(): void {
    this.stockText.set('');
    this.price.set(null);
    this.shares.set(null);
    this.date.set('');
  }

  /** 只存使用者輸入的庫存，不存結論；每次打開都重新算 */
  private save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.entries().map((e) => e.input)));
    } catch {}
  }

  private load(): CheckupInput[] {
    try {
      const list = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
      return Array.isArray(list) ? list.filter((i) => isCommonStock(i?.code) && i.price > 0 && i.shares > 0) : [];
    } catch {
      return [];
    }
  }
}
