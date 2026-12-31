import { DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { catchError, forkJoin, map, Observable, of, startWith, switchMap } from 'rxjs';
import { FOREIGN_NOTE, missingNote } from '../@service/chip-label';
import { freshnessNote } from '../@service/data-freshness';
import { InstitutionalService } from '../@service/institutional.service';
import { INST_DATA_BASE as BASE, yahooUrl } from '../@service/stock-info.service';
import { TableScrollComponent } from './table-scroll.component';
import type {
  BigHoldersFile,
  Category,
  Column,
  Direction,
  RankResult,
  RankRow,
} from '../models/institutional-rank.model';

const TOP_N = 30;
const EMPTY: RankResult = { rows: [], date: '', state: 'loading', meta: null };

const NET: Column = { label: '買賣超(張)', key: 'net_lots', type: 'lots' };
const CAP: Column = { label: '佔股本%', key: 'pct_cap', type: 'percent' };
const BIG_MAX_DAYS = 23; // 大戶持股每週公布，春節會停兩週
const COLUMNS: Record<Category, Column[]> = {
  foreign: [NET, { label: '外資持股%', key: 'ratio', type: 'percent' }],
  trust: [NET, CAP],
  dealer: [NET, CAP],
  three_inst_net: [
    { ...NET, label: '合計(張)' },
    { label: '外資', key: 'foreign_lots', type: 'lots' },
    { label: '投信', key: 'trust_lots', type: 'lots' },
    { label: '自營', key: 'dealer_lots', type: 'lots' },
    CAP,
  ],
  big_holders: [
    { label: '增減(百分點)', key: 'change', type: 'points' },
    { label: '大戶持股%', key: 'ratio', type: 'percent' },
    { label: '大戶人數', key: 'holders', type: 'count' },
  ],
};

/** 法人籌碼排行：資料來自自己 fork 的 tw-institutional-stocker 每日 JSON */
@Component({
  selector: 'app-institutional-rank',
  standalone: true,
  imports: [DecimalPipe, FormsModule, TableScrollComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @let r = result();
    <div class="mb-3 flex flex-wrap items-center gap-2 text-xs text-body">
      <select [ngModel]="category()" (ngModelChange)="category.set($event)" aria-label="類別" [class]="selectClass">
        <option value="foreign">外資</option>
        <option value="trust">投信</option>
        <option value="dealer">自營商</option>
        <option value="three_inst_net">三大法人合計</option>
        <option value="big_holders">大戶持股（每週）</option>
      </select>
      @if (isBig()) {
        <select [ngModel]="weeks()" (ngModelChange)="weeks.set($event)" aria-label="和幾週前比" [class]="selectClass">
          <option value="1">和上一週比</option>
          <option value="4">和 4 週前比</option>
          <option value="12">和 12 週前比</option>
        </select>
      } @else {
        <select [ngModel]="days()" (ngModelChange)="days.set($event)" aria-label="時間段" [class]="selectClass">
          @for (d of ['3', '5', '10', '20']; track d) { <option [value]="d">{{ d }} 日</option> }
        </select>
      }
      @if (!isBig() || r.state !== 'ok' || r.since) {
        <select [ngModel]="direction()" (ngModelChange)="direction.set($event)" aria-label="方向" [class]="selectClass">
          <option value="up">{{ isBig() ? '增加' : '買超' }}</option>
          <option value="down">{{ isBig() ? '減少' : '賣超' }}</option>
        </select>
      }
      @if (!isBig()) {
        <label class="flex items-center gap-1.5">
          <input type="checkbox" class="accent-[#4a1c1c]" [ngModel]="excludeEtf()" (ngModelChange)="excludeEtf.set($event)" />
          排除 ETF
        </label>
      }
      @if (r.date) { <span class="ml-auto text-muted">資料截至 {{ r.date }}{{ note() ? '（還沒到齊）' : '' }}</span> }
    </div>

    @if (note()) {
      <p class="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{{ note() }}</p>
    }

    @if (isBig()) {
      <p class="mb-3 text-xs text-muted">大戶是持有超過 1,000 張的股東，數字是他們合計占幾 %。{{ r.since ? '增減和 ' + r.since + ' 比；總股數變動超過 1% 的（增資、減資、分割）不列。' : '' }}沒有測過能不能提高報酬，只當參考。來源：<a href="https://data.gov.tw/dataset/11452" target="_blank" rel="noopener" class="underline">集保戶股權分散表</a>（<a href="https://data.gov.tw/license" target="_blank" rel="noopener" class="underline">政府資料開放授權</a>）。</p>
      @if (r.state === 'ok' && !r.since) {
        <p class="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">還沒有{{ weeks() === '1' ? '上一週' : ' ' + weeks() + ' 週前' }}的資料可以比，先照大戶持股比例由高到低排。資料從 2026/12/24 開始累積，更早的查不到。</p>
      }
    } @else if (!excludeEtf()) { <p class="mb-3 text-xs text-muted">6 碼都是數字的 ETF（例如 009816、006208）來源沒有收，不在名單裡。</p> }
    @if (warning(); as w) {
      <p class="mb-3 rounded-md border border-[#f3cec7] bg-[#fbeae7] px-3 py-2 text-xs font-semibold text-[#8f2d1e]">{{ w }}</p>
    }

    <app-table-scroll boxClass="max-h-[480px]">
      <table class="w-full text-sm">
        <thead class="sticky top-0 bg-[#faf6f5] text-xs text-muted">
          <tr>
            <th class="px-3 py-2 text-left">#</th>
            <th class="px-3 py-2 text-left">股票</th>
            <th class="px-3 py-2 text-left">市場</th>
            @for (c of columns(); track c.label) { <th class="whitespace-nowrap px-3 py-2 text-right">{{ c.label }}</th> }
          </tr>
        </thead>
        <tbody class="divide-y divide-[#f0e7e5]">
          @for (row of rows(); track row.code; let i = $index) {
            <tr class="hover:bg-[#fdf9f7]">
              <td class="px-3 py-2 text-muted">{{ i + 1 }}</td>
              <td class="whitespace-nowrap px-3 py-2"><a [href]="yahooUrl(row.code, row.market)" target="_blank" rel="noopener" class="underline decoration-[#d9c3bf] underline-offset-4 hover:decoration-[#4a1c1c]"><b class="mr-1.5 font-mono">{{ row.code }}</b>{{ row.name }}</a></td>
              <td class="px-3 py-2 text-xs text-muted">{{ row.market }}</td>
              @for (c of columns(); track c.label) {
                @let v = value(row, c);
                <td class="px-3 py-2 text-right font-mono" [class.price-up]="c.type === 'lots' && v > 0" [class.price-down]="c.type === 'lots' && v < 0">
                  @switch (c.type) {
                    @case ('lots') { {{ v > 0 ? '+' : '' }}{{ v | number }} }
                    @case ('points') { <span [class.price-up]="v > 0" [class.price-down]="v < 0">{{ row.change === undefined ? '—' : (v > 0 ? '+' : '') + (v | number: '1.2-2') }}</span> }
                    @case ('count') { {{ v | number }} }
                    @case ('percent') { {{ isUnknown(row, c) ? '—' : (v | number: '1.2-2') + '%' }} }
                  }
                </td>
              }
            </tr>
          } @empty {
            <tr>
              <td [attr.colspan]="3 + columns().length" class="px-3 py-8 text-center text-xs text-muted">
                {{ r.state === 'loading' ? '載入中…' : r.state === 'error' ? '法人排行載入失敗，請稍後重試' : '此條件下無資料' }}
              </td>
            </tr>
          }
        </tbody>
      </table>
    </app-table-scroll>
  `,
})
export class InstitutionalRankComponent {
  private readonly http = inject(HttpClient);

  private readonly institutional = inject(InstitutionalService);

  readonly yahooUrl = yahooUrl;
  readonly selectClass =
    'rounded-md border border-[#e0d4d2] bg-[#faf6f5] px-2.5 py-1.5 font-semibold outline-none hover:border-[#4a1c1c] focus:border-[#4a1c1c]';
  readonly category = signal<Category>('foreign');
  readonly days = signal('5');
  readonly weeks = signal('1');
  readonly isBig = computed(() => this.category() === 'big_holders');
  readonly direction = signal<Direction>('up');
  readonly excludeEtf = signal(true);

  private readonly query = computed(() => ({
    category: this.category(),
    period: this.isBig() ? this.weeks() : this.days(),
    direction: this.direction(),
  }));

  // switchMap：快速切換條件時，自動丟掉舊的回應
  readonly result = toSignal(
    toObservable(this.query).pipe(
      switchMap((q) =>
        // 版本說明要和排行一起重讀，傍晚前就開著的網頁才看得到「還沒到齊」
        forkJoin([this.load(q.category, q.period, q.direction), this.institutional.readMeta()]).pipe(
          map(([result, meta]) => ({ ...result, meta })),
          catchError(() => of<RankResult>({ ...EMPTY, state: 'error' })),
          startWith<RankResult>(EMPTY),
        ),
      ),
    ),
    { initialValue: EMPTY },
  );

  readonly columns = computed(() => COLUMNS[this.category()]);
  readonly rows = computed(() =>
    this.result()
      .rows.filter((r) => !this.excludeEtf() || isStock(r.code))
      .slice(0, TOP_N),
  );

  /** 資料還沒到齊的說明；外資持股只影響外資那一類；大戶持股每週公布，和這個版本無關 */
  readonly note = computed(() => {
    if (this.isBig()) return '';
    const note = missingNote(this.result().meta, this.result().date);
    return note === FOREIGN_NOTE && this.category() !== 'foreign' ? '' : note;
  });

  readonly warning = computed(() => {
    const { date } = this.result();
    if (this.isBig()) return date && Date.now() - Date.parse(date) > BIG_MAX_DAYS * 86_400_000 ? `大戶持股只到 ${date}，超過三週沒有更新，先不要依這個判斷。` : '';
    const stale = date ? freshnessNote(date.replaceAll('-', '/'), new Date(), '排行', '先不要依這個判斷。') : null;
    return stale?.isWarning ? stale.text : '';
  });

  value(row: RankRow, column: Column): number {
    return Number(row[column.key]) || 0;
  }

  /** 上櫃 ETF 官方沒有公布股數，算不出占股本幾 %，不能寫成 0.00% */
  isUnknown(row: RankRow, column: Column): boolean {
    return column.type === 'percent' && row.market === 'TPEX' && !isStock(row.code);
  }

  private load(category: Category, period: string, direction: Direction): Observable<Omit<RankResult, 'meta'>> {
    if (category === 'big_holders') {
      return this.http.get<BigHoldersFile>(`${BASE}/big_holders.json`).pipe(map((file) => ({ ...rankBigHolders(file, Number(period), direction), date: file.date, state: 'ok' })));
    }
    const name =
      category === 'three_inst_net'
        ? `top_three_inst_net_${period}_${direction}`
        : `top_${category}_change_${period}_${direction}`;
    return this.http
      .get<RankRow[]>(`${BASE}/${name}.json`)
      .pipe(map((rows) => ({ rows, date: rows[0]?.date ?? '', state: 'ok' })));
  }
}

/** 一般股票是 4 碼且不以 00 開頭；0050、0056 這類是 ETF */
export function isStock(code: string): boolean {
  return /^(?!00)\d{4}$/.test(code);
}

/** 大戶持股比例增加（減少）最多的在上面；還沒有以前的資料可以比，就照比例由高到低 */
export function rankBigHolders({ rows, since }: BigHoldersFile, weeks: number, direction: Direction): Pick<RankResult, 'rows' | 'since'> {
  if (!since[weeks]) return { rows: [...rows].sort((a, b) => b.ratio! - a.ratio!), since: '' };
  const sign = direction === 'up' ? 1 : -1;
  const changed = rows.map((r) => ({ ...r, change: r[`change_${weeks}`] })).filter((r) => r.change !== undefined && r.change * sign > 0);
  return { rows: changed.sort((a, b) => (b.change! - a.change!) * sign), since: since[weeks] };
}
