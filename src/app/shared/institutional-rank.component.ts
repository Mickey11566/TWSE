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
  Category,
  Column,
  Direction,
  MainForceFile,
  RankResult,
  RankRow,
} from '../models/institutional-rank.model';

const TOP_N = 30;
const EMPTY: RankResult = { rows: [], date: '', missing: [], hidden: 0, state: 'loading', meta: null };

const NET: Column = { label: '買賣超(張)', key: 'net_lots', type: 'lots' };
const CAP: Column = { label: '佔股本%', key: 'pct_cap', type: 'percent' };
const COLUMNS: Record<Category, Column[]> = {
  foreign: [NET, { label: '外資持股%', key: 'ratio', type: 'percent' }],
  trust: [NET, CAP],
  dealer: [NET, CAP],
  main_force: [NET, { label: '分點數', key: 'n_brokers', type: 'count' }],
  three_inst_net: [
    { ...NET, label: '合計(張)' },
    { label: '外資', key: 'foreign_lots', type: 'lots' },
    { label: '投信', key: 'trust_lots', type: 'lots' },
    { label: '自營', key: 'dealer_lots', type: 'lots' },
    CAP,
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
        <option value="main_force">主力（券商分點）</option>
        <option value="three_inst_net">三大法人合計</option>
      </select>
      <select [ngModel]="days()" (ngModelChange)="days.set($event)" aria-label="時間段" [class]="selectClass">
        @for (d of ['3', '5', '10', '20']; track d) { <option [value]="d">{{ d }} 日</option> }
      </select>
      <select [ngModel]="direction()" (ngModelChange)="direction.set($event)" aria-label="方向" [class]="selectClass">
        <option value="up">買超</option>
        <option value="down">賣超</option>
      </select>
      <label class="flex items-center gap-1.5">
        <input type="checkbox" class="accent-[#4a1c1c]" [ngModel]="excludeEtf()" (ngModelChange)="excludeEtf.set($event)" />
        排除 ETF
      </label>
      @if (r.date) { <span class="ml-auto text-muted">資料截至 {{ r.date }}{{ note() ? '（還沒到齊）' : '' }}</span> }
    </div>

    @if (note()) {
      <p class="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{{ note() }}</p>
    }

    @if (r.hidden) {
      <p class="mb-3 text-xs text-muted">只列 {{ days() }} 天都有資料的股票。來源每天只抓約 85 檔熱門股，另有 {{ r.hidden }} 檔缺幾天，沒有列出。</p>
    }
    @if (category() === 'main_force') { <p class="mb-3 text-xs text-muted">分點數：期間內，有幾家券商分點排進當天買超或賣超的前 15 名。</p> }
    @if (!excludeEtf()) { <p class="mb-3 text-xs text-muted">6 碼都是數字的 ETF（例如 009816、006208）來源沒有收，不在名單裡。</p> }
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
                    @case ('percent') { {{ isUnknown(row, c) ? '—' : (v | number: '1.2-2') + '%' }} }
                    @default { {{ v }} }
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
  readonly direction = signal<Direction>('up');
  readonly excludeEtf = signal(true);

  private readonly query = computed(() => ({
    category: this.category(),
    days: this.days(),
    direction: this.direction(),
  }));

  // switchMap：快速切換條件時，自動丟掉舊的回應
  readonly result = toSignal(
    toObservable(this.query).pipe(
      switchMap((q) =>
        // 版本說明要和排行一起重讀，傍晚前就開著的網頁才看得到「還沒到齊」
        forkJoin([this.load(q.category, q.days, q.direction), this.institutional.readMeta()]).pipe(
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

  /** 資料還沒到齊的說明；主力（券商分點）沒有分版本，外資持股只影響外資那一類 */
  readonly note = computed(() => {
    const note = missingNote(this.result().meta, this.result().date);
    const isAffected = note === FOREIGN_NOTE ? this.category() === 'foreign' : this.category() !== 'main_force';
    return isAffected ? note : '';
  });

  readonly warning = computed(() => {
    const { date, missing } = this.result();
    const stale = date ? freshnessNote(date.replaceAll('-', '/'), new Date(), '排行', '先不要依這個判斷。') : null;
    if (stale?.isWarning) return stale.text;
    if (missing.length) return `此區間缺 ${missing.length} 個交易日的分點資料（${missing.join('、')}），累計值偏小。`;
    return '';
  });

  value(row: RankRow, column: Column): number {
    return Number(row[column.key]) || 0;
  }

  /** 上櫃 ETF 官方沒有公布股數，算不出占股本幾 %，不能寫成 0.00% */
  isUnknown(row: RankRow, column: Column): boolean {
    return column.type === 'percent' && row.market === 'TPEX' && !isStock(row.code);
  }

  private load(category: Category, days: string, direction: Direction): Observable<Omit<RankResult, 'meta'>> {
    if (category === 'main_force') {
      return this.http.get<MainForceFile>(`${BASE}/main_force_rankings.json`).pipe(
        map((file) => {
          const missing = file.window_meta?.[days]?.missing ?? [];
          const all = mergeSplitRows(file.windows[days] ?? []);
          // 來源每天只抓約 85 檔熱門股；中間缺幾天的，累計只加到有抓到的日子，排名會不對
          const complete = all.filter((r) => (r.days ?? 0) >= Number(days) - missing.length);
          const rows =
            direction === 'up'
              ? complete.filter((r) => r.net_lots > 0)
              : complete.reverse().filter((r) => r.net_lots < 0);
          return { rows, date: file.date, missing, hidden: all.length - complete.length, state: 'ok' };
        }),
      );
    }
    const name =
      category === 'three_inst_net'
        ? `top_three_inst_net_${days}_${direction}`
        : `top_${category}_change_${days}_${direction}`;
    return this.http
      .get<RankRow[]>(`${BASE}/${name}.json`)
      .pipe(map((rows) => ({ rows, date: rows[0]?.date ?? '', missing: [], hidden: 0, state: 'ok' })));
  }
}

/** 一般股票是 4 碼且不以 00 開頭；0050、0056 這類是 ETF */
export function isStock(code: string): boolean {
  return /^(?!00)\d{4}$/.test(code);
}

/**
 * 主力資料的來源有時把同一檔拆成兩筆（日期不重疊），代碼也可能少掉前面的 0。
 * 這裡補齊代碼、把張數加總後由大到小排序。分點可能重複，無法加總，取較大值。
 */
export function mergeSplitRows(rows: RankRow[]): RankRow[] {
  const merged = new Map<string, RankRow>();
  for (const row of rows) {
    const code = row.code.padStart(4, '0');
    const same = merged.get(code);
    merged.set(code, {
      ...row,
      code,
      name: same?.name || row.name,
      market: same?.market || row.market,
      net_lots: row.net_lots + (same?.net_lots ?? 0),
      n_brokers: Math.max(row.n_brokers ?? 0, same?.n_brokers ?? 0),
      days: (row.days ?? 0) + (same?.days ?? 0),
    });
  }
  return Array.from(merged.values()).sort((a, b) => b.net_lots - a.net_lots);
}
