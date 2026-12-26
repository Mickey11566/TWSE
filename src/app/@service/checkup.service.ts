import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { catchError, firstValueFrom, map, of } from 'rxjs';
import { checkHolding } from './checkup';
import { PLAN_RULES } from './plan-rules';
import { StockInfoService } from './stock-info.service';
import { TechnicalAnalysisService } from './technical-analysis.service';
import type { CheckupData, CheckupInput, CheckupResult } from '../models/checkup.model';
import type { ChipHistory, PlanData, RevenueHistory } from '../models/plan.model';
import type { StockHistory } from '../models/triple-signal.model';

/** 大盤、籌碼、營收多久重抓一次；網頁一直開著，也會換成當天晚上更新的資料 */
const CACHE_MS = 10 * 60 * 1000;
/** 法人資料每天都會列出有成交的股票；停在這麼多天以前，股價又抓不到，多半是下市了 */
const GONE_MS = 14 * 24 * 60 * 60 * 1000;

/** 籌碼、營收分成三份檔案，檔名的後半段：上櫃、上市其他產業、上市電子股；小的先找 */
const OTC = '-otc';
const LISTED = ['-others', ''];

const isPlan = (d: PlanData) => !!d?.market && !!d.dataDate;
const isChips = (d: ChipHistory) => Array.isArray(d?.weeks) && !!d.flow && !!d.margin;
const isRevenue = (d: RevenueHistory) => Array.isArray(d?.months) && !!d.revenue;

/** 持股健檢：抓最新的資料，再交給 checkup.ts 判斷 */
@Injectable({ providedIn: 'root' })
export class CheckupService {
  private readonly http = inject(HttpClient);
  private readonly analysis = inject(TechnicalAnalysisService);
  private readonly stocks$ = inject(StockInfoService).latest$;
  private readonly files = new Map<string, { time: number; data: Promise<unknown> }>();

  /** @returns 健檢結果；沒辦法檢查時回傳原因 */
  async check(input: CheckupInput): Promise<CheckupResult | string> {
    const [history, plan, records] = await Promise.all([this.loadHistory(input), this.load<PlanData>('plan.json', isPlan), this.loadRecords(input)]);
    return history ? checkHolding(input, history, { plan, ...records }) : this.whyNoPrice(input);
  }

  /** 抓不到股價的原因 */
  private async whyNoPrice({ code, price }: CheckupInput): Promise<string> {
    const listed = await this.analysis.listingDate(code);
    if (listed) {
      const stop = Number((price * (1 - PLAN_RULES.stopLossPercent / 100)).toFixed(2));
      return `這檔 ${listed} 才上市（櫃），股價還不到 30 天，規則也沒有測過這麼新的股票。可以先只看停損：收盤比均價低 ${PLAN_RULES.stopLossPercent}%（${stop} 元）就準備賣。`;
    }
    const stocks = await firstValueFrom(this.stocks$.pipe(catchError(() => of([]))));
    const date = stocks.find((s) => s.code === code)?.date;
    if (date && Date.now() - Date.parse(date) > GONE_MS) {
      return `這檔 ${date.replaceAll('-', '/')} 以後就沒有交易資料，可能已經下市或換了代號，請看券商或公司的公告。`;
    }
    return '抓不到這檔的股價，可能是網路不穩。請稍後再試。';
  }

  private async loadHistory({ code, market }: CheckupInput): Promise<StockHistory | null> {
    if (market === 'TPEX') return this.analysis.getStockHistory(code, '.TWO');
    const listed = await this.analysis.getStockHistory(code, '.TW');
    // 名稱清單讀不到時不知道是上市還是上櫃，兩個都試
    return listed ?? (market ? null : this.analysis.getStockHistory(code, '.TWO'));
  }

  /** 這檔的籌碼和營收；都找不到時，給最後找的那一份 */
  private async loadRecords({ code, market }: CheckupInput): Promise<Pick<CheckupData, 'chips' | 'revenue'>> {
    const suffixes = market === 'TPEX' ? [OTC] : market ? LISTED : [...LISTED, OTC]; // 不知道市場就全部找
    for (const suffix of suffixes) {
      const chips = await this.load<ChipHistory>(`chips${suffix}.json`, isChips);
      const isLast = suffix === suffixes.at(-1);
      if (chips?.flow[code] || isLast) return { chips, revenue: await this.load<RevenueHistory>(`revenue${suffix}.json`, isRevenue) };
    }
    return { chips: null, revenue: null };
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
