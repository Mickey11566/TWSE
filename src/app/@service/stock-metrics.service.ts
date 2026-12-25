import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { catchError, map, Observable, of, switchMap } from 'rxjs';
import { isTradingDay, previousTradingDay, taipeiDate } from './trading-days';
import type {
  CumulativeEps,
  DailyInstitutionalData,
  InstitutionalFlow,
  TwseEpsRow,
  TwseInstitutionalResponse,
} from '../models/stock-metrics.model';

/** 法人日報最多往回找幾個交易日：今天的還沒公布、颱風假、證交所給錯報表時會用到 */
const LOOKBACK_DAYS = 4;

@Injectable({ providedIn: 'root' })
export class StockMetricsService {
  private readonly epsUrl = '/twse-api/v1/opendata/t187ap14_L';
  private readonly institutionalUrl = '/twse-data/rwd/zh/fund/T86';

  constructor(private http: HttpClient) {}

  /** 上市公司最新公布的 EPS，是今年累計到那一季的；來源只有最新一季，沒有去年的可以比 */
  getCumulativeEps(): Observable<Map<string, CumulativeEps>> {
    return this.http.get<TwseEpsRow[]>(this.epsUrl).pipe(
      map((rows) => {
        const results = new Map<string, CumulativeEps>();
        for (const row of rows ?? []) {
          const code = row['公司代號']?.trim();
          const year = this.parseYear(row['年度']);
          const quarter = this.parseQuarter(row['季別']);
          const value = this.parseNumber(row['基本每股盈餘(元)']);
          if (code && year !== null && quarter !== null && value !== null) results.set(code, { year, quarter, value });
        }
        return results;
      }),
    );
  }

  /** 取得最近有資料的證交所三大法人買賣超日報；週末和國定假日直接跳過 */
  getLatestInstitutionalData(): Observable<DailyInstitutionalData | null> {
    const today = taipeiDate();
    return this.fetchInstitutionalData(isTradingDay(today) ? today : previousTradingDay(today), LOOKBACK_DAYS);
  }

  /** @param date YYYY/MM/DD */
  private fetchInstitutionalData(date: string, lookback: number): Observable<DailyInstitutionalData | null> {
    const params = new HttpParams()
      .set('date', date.replaceAll('/', ''))
      .set('selectType', 'ALL')
      .set('response', 'json');

    return this.http.get<TwseInstitutionalResponse>(this.institutionalUrl, { params }).pipe(
      map((response) => this.parseInstitutionalResponse(response, date)),
      catchError(() => of(null)),
      switchMap((result) => (result || !lookback ? of(result) : this.fetchInstitutionalData(previousTradingDay(date), lookback - 1))),
    );
  }

  private parseInstitutionalResponse(
    response: TwseInstitutionalResponse,
    date: string,
  ): DailyInstitutionalData | null {
    const rows = response?.data;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    // 證交所忙的時候會回「別天的報表」，標題的日期不對就不用
    if (response.title && !response.title.startsWith(this.formatRocDate(date))) return null;

    const fields = response.fields ?? [];
    const codeIndex = this.findFieldIndex(fields, ['證券代號', '股票代號'], 0);
    const foreignIndex = this.findFieldIndex(fields, ['外陸資買賣超股數(不含外資自營商)', '外資及陸資買賣超股數'], 4);
    const foreignDealerIndex = this.findFieldIndex(fields, ['外資自營商買賣超股數'], 7);
    const trustIndex = this.findFieldIndex(fields, ['投信買賣超股數'], 10);
    const dealerIndex = this.findFieldIndex(fields, ['自營商買賣超股數'], 11, ['外資', '自行買賣', '避險']); // 「外資自營商」也含這幾個字
    const totalIndex = this.findFieldIndex(fields, ['三大法人買賣超股數'], 18);
    const byCode = new Map<string, InstitutionalFlow>();

    for (const row of rows) {
      const code = row[codeIndex]?.trim();
      if (!code || !/^\d{4,6}$/.test(code)) continue;

      const foreignNetShares = this.parseNumber(row[foreignIndex]) ?? 0;
      const foreignDealerNetShares = this.parseNumber(row[foreignDealerIndex]) ?? 0;
      const trustNetShares = this.parseNumber(row[trustIndex]) ?? 0;
      const dealerNetShares = this.parseNumber(row[dealerIndex]) ?? 0;
      const totalNetShares = this.parseNumber(row[totalIndex]);
      // 證交所忙的時候，有些列的數字會跑到隔壁欄：加起來不等於合計的不用，寧可顯示沒資料
      if (foreignNetShares + foreignDealerNetShares + trustNetShares + dealerNetShares !== totalNetShares) continue;

      byCode.set(code, { foreignNetShares, trustNetShares, dealerNetShares, totalNetShares });
    }

    return byCode.size ? { date: date.replaceAll('/', '-'), isPreliminary: !this.includesBlockTrades(response.notes), byCode } : null;
  }

  /** 說明會寫「含一般、零股、盤後定價、鉅額，不含…」或「…不含鉅額…」 */
  private includesBlockTrades(notes: string[] = []): boolean {
    const note = notes.find((n) => n.includes('本統計資訊含')) ?? '';
    return note.split('不含')[0].includes('鉅額');
  }

  private findFieldIndex(fields: string[], candidates: string[], fallback: number, excludes: string[] = []): number {
    const found = fields.findIndex((field) =>
      candidates.some((candidate) => field.includes(candidate)) &&
      !excludes.some((excluded) => field.includes(excluded)),
    );
    return found >= 0 ? found : fallback;
  }

  private parseYear(value?: string): number | null {
    const match = value?.match(/\d{3,4}/);
    if (!match) return null;
    const year = Number(match[0]);
    return year < 1911 ? year + 1911 : year;
  }

  private parseQuarter(value?: string): number | null {
    if (!value) return null;
    const chineseQuarter = value.match(/[一二三四]/)?.[0];
    if (chineseQuarter) return ['一', '二', '三', '四'].indexOf(chineseQuarter) + 1;
    const quarterMatch = value.match(/(?:第\s*)?([1-4])\s*季|(?:Q|q)\s*([1-4])|^\s*([1-4])\s*$/);
    const quarter = quarterMatch?.[1] ?? quarterMatch?.[2] ?? quarterMatch?.[3];
    return quarter ? Number(quarter) : null;
  }

  private parseNumber(value?: string): number | null {
    if (!value || value.trim() === '--') return null;
    const normalized = value.replace(/,/g, '').trim();
    const negative = normalized.startsWith('(') && normalized.endsWith(')');
    const parsed = Number(normalized.replace(/[()+]/g, ''));
    if (!Number.isFinite(parsed)) return null;
    return negative ? -parsed : parsed;
  }

  /** 證交所報表標題的寫法：115年12月24日 */
  private formatRocDate(date: string): string {
    const [year, month, day] = date.split('/');
    return `${Number(year) - 1911}年${month}月${day}日`;
  }
}
