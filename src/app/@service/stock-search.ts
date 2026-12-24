/** 用使用者打的字找股票：上市、上櫃的個股都可以（純函式） */
import { isCommonStock } from './triple-signal';
import type { StockInfo } from '../models/stock-info.model';

const MAX_SUGGESTIONS = 20;

/** 全形數字也可以 */
const normalize = (text: string) => text.normalize('NFKC').trim();

/** 使用者打的字 → 股票；找不到或不適用時回傳原因 */
export function findStock(text: string, stocks: Map<string, StockInfo>): StockInfo | string {
  const keyword = normalize(text);
  if (!keyword) return '請輸入股票代號或名稱';
  const code = /^\d{4,6}[A-Z]?/i.exec(keyword)?.[0].toUpperCase();
  if (code) {
    if (code.startsWith('00')) return 'ETF 不適用，這套規則只測過個股';
    // 名稱清單讀不到時，還是可以用代號查
    const found = stocks.get(code) ?? (stocks.size ? null : { code, name: '', market: '' });
    return code.length === 4 && found ? found : `找不到 ${code}，請確認代號`;
  }
  const matches = [...stocks.values()].filter((s) => isCommonStock(s.code) && s.name.includes(keyword));
  const exact = matches.find((s) => s.name === keyword) ?? (matches.length === 1 ? matches[0] : null);
  if (exact) return exact;
  if (!matches.length) return `找不到「${keyword}」，請改用代號`;
  const examples = matches.slice(0, 3).map((s) => `${s.code} ${s.name}`).join('、');
  return `有 ${matches.length} 檔符合「${keyword}」（${examples}…），請改用代號`;
}

/** 打字時列出符合的股票，開頭就符合的排前面 */
export function suggestStocks(text: string, stocks: Map<string, StockInfo>): StockInfo[] {
  const keyword = normalize(text);
  if (!keyword) return [];
  const isStart = (s: StockInfo) => s.code.startsWith(keyword) || s.name.startsWith(keyword);
  return [...stocks.values()]
    .filter((s) => isCommonStock(s.code) && (isStart(s) || s.name.includes(keyword)))
    .sort((a, b) => Number(isStart(b)) - Number(isStart(a)))
    .slice(0, MAX_SUGGESTIONS);
}
