import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { catchError, map, Observable, of, shareReplay } from 'rxjs';
import type { InstLatest, StockInfo } from '../models/stock-info.model';

/** 自己 fork 的 tw-institutional-stocker 每日資料 */
export const INST_DATA_BASE = 'https://mickey11566.github.io/tw-institutional-stocker/data';

/** Yahoo 股市個股頁；上市 .TW、上櫃 .TWO，不知道市場時只帶代號也能開 */
export function yahooUrl(code: string, market?: string): string {
  const suffix = market === 'TWSE' ? '.TW' : market === 'TPEX' ? '.TWO' : '';
  return `https://tw.stock.yahoo.com/quote/${code}${suffix}`;
}

/** 股票代號 → 名稱、市場 */
@Injectable({ providedIn: 'root' })
export class StockInfoService {
  /** 每檔最新一天的法人資料，股票清單也是從這裡來；只抓一次 */
  readonly latest$: Observable<InstLatest[]> = inject(HttpClient)
    .get<InstLatest[]>(`${INST_DATA_BASE}/stock_three_inst_latest.json`)
    .pipe(shareReplay(1));

  /** 抓不到就給空表，畫面仍會顯示代號 */
  readonly stocks$: Observable<Map<string, StockInfo>> = this.latest$.pipe(
    map((list) => new Map(list.map((s) => [s.code, s]))),
    catchError(() => of(new Map<string, StockInfo>())),
    shareReplay(1),
  );
}
