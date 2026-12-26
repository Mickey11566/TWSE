import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { catchError, forkJoin, map, Observable, of, shareReplay } from 'rxjs';
import { missingNote } from './chip-label';
import { INST_DATA_BASE, StockInfoService } from './stock-info.service';
import type { ChipData, InstMeta } from '../models/institutional-rank.model';
import type { InstLatest } from '../models/stock-info.model';

/** 法人資料是哪一版，和每檔近 20 日的增減 */
@Injectable({ providedIn: 'root' })
export class InstitutionalService {
  private readonly http = inject(HttpClient);

  /** 現在是哪一版；抓不到就是 null，當作不知道。網頁開著時晚上會換版，所以每次都重讀，要和排行一起抓 */
  readMeta(): Observable<InstMeta | null> {
    return this.http.get<InstMeta>(`${INST_DATA_BASE}/meta.json`).pipe(catchError(() => of(null)));
  }

  /** 抓不到就是 null，畫面沿用報表上的標籤 */
  readonly chips$: Observable<ChipData | null> = forkJoin([inject(StockInfoService).latest$, this.readMeta()]).pipe(
    map(([stocks, meta]) => toChipData(stocks, meta)),
    catchError(() => of(null)),
    shareReplay(1),
  );
}

function toChipData(stocks: InstLatest[], meta: InstMeta | null): ChipData | null {
  const date = stocks.reduce((latest, s) => (s.date > latest ? s.date : latest), '');
  const changes = new Map<string, number>();
  for (const s of stocks) {
    // 停牌的股票停在舊日期，不能當成今天的
    if (s.date === date && typeof s.change_20 === 'number') changes.set(s.code, s.change_20);
  }
  return changes.size ? { date, note: missingNote(meta, date), changes } : null;
}
