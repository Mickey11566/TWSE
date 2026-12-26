import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import type { BlockSignals, Verdict } from '../models/block-warrant.model';

/** 自己 fork 的 tw-block-warrant，每交易日 19:00 更新，20:10 換成法人最終版 */
export const BLOCK_WARRANT_BASE = 'https://mickey11566.github.io/tw-block-warrant/';

/** 順序＝表格排序 */
export const VERDICTS: { key: Verdict; label: string; hint: string; badge: string }[] = [
  { key: 'same_dir_buy', label: '同向買入', hint: '鉅額買進，權證也強勢連買', badge: 'bg-[#b82e1f] text-white' },
  { key: 'lean_buy', label: '偏買', hint: '鉅額買＋權證偏買，或鉅額中性＋權證強勢連買', badge: 'bg-[#fbeae7] text-[#8f2d1e]' },
  { key: 'hedge_suspect', label: '避險換倉', hint: '賣現貨、買權證，剔除不買', badge: 'bg-amber-100 text-amber-900' },
  { key: 'sell_avoid', label: '出貨避開', hint: '鉅額賣出，權證的買方沒有占上風', badge: 'bg-emerald-100 text-emerald-900' },
  { key: 'unclear', label: '不明', hint: '權證成交太少或證據矛盾', badge: 'bg-[#f5efee] text-muted' },
];

/** 來源是 Python 輸出，會有 NaN / Infinity，不是合法 JSON，先換成 null */
export function parseSignals(text: string): BlockSignals {
  return JSON.parse(text.replace(/([:[,]\s*)(?:NaN|-?Infinity)(?=\s*[,}\]])/g, '$1null'));
}

@Injectable({ providedIn: 'root' })
export class BlockWarrantService {
  private readonly http = inject(HttpClient);

  load(): Observable<BlockSignals> {
    return this.http
      .get(`${BLOCK_WARRANT_BASE}signals.json`, { responseType: 'text' })
      .pipe(map(parseSignals));
  }
}
