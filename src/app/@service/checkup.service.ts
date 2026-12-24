import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { catchError, firstValueFrom, map, of } from 'rxjs';
import { checkHolding } from './checkup';
import { TechnicalAnalysisService } from './technical-analysis.service';
import type { CheckupData, CheckupInput, CheckupResult } from '../models/checkup.model';
import type { ChipHistory, PlanData, RevenueHistory } from '../models/plan.model';
import type { StockHistory } from '../models/triple-signal.model';

/** 大盤、籌碼、營收多久重抓一次；網頁一直開著，也會換成當天晚上更新的資料 */
const CACHE_MS = 10 * 60 * 1000;

const isPlan = (d: PlanData) => !!d?.market && !!d.dataDate;
const isChips = (d: ChipHistory) => Array.isArray(d?.weeks) && !!d.flow && !!d.margin;
const isRevenue = (d: RevenueHistory) => Array.isArray(d?.months) && !!d.revenue;

/** 持股健檢：抓最新的資料，再交給 checkup.ts 判斷 */
@Injectable({ providedIn: 'root' })
export class CheckupService {
  private readonly http = inject(HttpClient);
  private readonly analysis = inject(TechnicalAnalysisService);
  private readonly files = new Map<string, { time: number; data: Promise<unknown> }>();

  /** @returns 健檢結果；沒辦法檢查時回傳原因 */
  async check(input: CheckupInput): Promise<CheckupResult | string> {
    const [history, plan, records] = await Promise.all([this.loadHistory(input), this.load<PlanData>('plan.json', isPlan), this.loadRecords(input)]);
    return history ? checkHolding(input, history, { plan, ...records }) : '抓不到這檔的股價，可能是剛上市不到 30 天，或網路不穩。請稍後再試。';
  }

  private async loadHistory({ code, market }: CheckupInput): Promise<StockHistory | null> {
    if (market === 'TPEX') return this.analysis.getStockHistory(code, '.TWO');
    const listed = await this.analysis.getStockHistory(code, '.TW');
    // 名稱清單讀不到時不知道是上市還是上櫃，兩個都試
    return listed ?? (market ? null : this.analysis.getStockHistory(code, '.TWO'));
  }

  /** 這檔的籌碼和營收。電子股和其他產業分開存，先找比較小的那份；上櫃只有營收 */
  private async loadRecords({ code, market }: CheckupInput): Promise<Pick<CheckupData, 'chips' | 'revenue'>> {
    if (market === 'TPEX') return { chips: null, revenue: await this.load('revenue-otc.json', isRevenue) };
    const others = await this.load<ChipHistory>('chips-others.json', isChips);
    const suffix = others?.flow[code] ? '-others' : '';
    const [chips, revenue] = await Promise.all([this.load<ChipHistory>(`chips${suffix}.json`, isChips), this.load<RevenueHistory>(`revenue${suffix}.json`, isRevenue)]);
    return { chips, revenue };
  }

  /** 讀每日排程算好的檔案；讀不到或格式不對是 null */
  private load<T>(file: string, isValid: (data: T) => boolean): Promise<T | null> {
    const cached = this.files.get(file);
    if (cached && Date.now() - cached.time < CACHE_MS) return cached.data as Promise<T | null>;
    const data = firstValueFrom(
      this.http.get<T>(`data/${file}`).pipe(
        map((body) => (isValid(body) ? body : null)),
        catchError(() => of(null)),
      ),
    );
    this.files.set(file, { time: Date.now(), data });
    return data;
  }
}
