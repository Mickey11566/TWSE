// 官方收盤價：持股健檢、雷達面板在網頁上抓 Yahoo 的股價，用這份換成官方的（做法在 src/app/@service/official-closes.ts）
// 每次部署補上新的交易日，依股票代號最後一碼分成 10 份存在 public/data/closes-0.json～closes-9.json，網頁只要抓其中一份
import { isCommonStock } from '../src/app/@service/triple-signal.ts';

const LAST_DIGITS = [...'0123456789'];
const MIN_STOCKS = 1500; // 上市加上櫃大約 1,950 檔有成交，太少就是資料不對

export const CLOSES_FILES = LAST_DIGITS.map((digit) => `closes-${digit}.json`);

/** 10 份合成一份；少了任何一份、或日期不一樣就是 null */
export function joinCloses(files) {
  const days = files[0]?.days;
  if (!files.every((file) => file?.closes && String(file.days) === String(days))) return null;
  return { days, closes: Object.assign({}, ...files.map((file) => file.closes)) };
}

/** 依代號最後一碼分成 10 份，順序和 CLOSES_FILES 相同 */
export const splitCloses = ({ days, closes }) =>
  LAST_DIGITS.map((digit) => ({ days, closes: Object.fromEntries(Object.entries(closes).filter(([code]) => code.endsWith(digit))) }));

/** 只留 from 以後的；整段都沒有成交的（下市很久）不留 */
export function keepClosesFrom({ days, closes }, from) {
  const start = days.filter((day) => day < from).length;
  const kept = Object.entries(closes).map(([code, list]) => [code, list.slice(start)]);
  return { days: days.slice(start), closes: Object.fromEntries(kept.filter(([, list]) => list.some(Boolean))) };
}

/**
 * 加上某一天的收盤價（不修改傳進來的）；中間漏掉的日子也插得進去
 * @param prices 代號 → 收盤價，上市和上櫃都要有；當天沒有成交的股票不會在裡面
 */
export function addCloses({ days, closes }, date, prices) {
  const stocks = [...prices].filter(([code, price]) => isCommonStock(code) && price > 0);
  if (stocks.length < MIN_STOCKS) throw new Error(`${date} 只有 ${stocks.length} 檔有收盤價`);
  const at = days.filter((day) => day < date).length;
  const priceOf = new Map(stocks);
  const codes = [...new Set([...Object.keys(closes), ...priceOf.keys()])].sort();
  const row = (code) => (closes[code] ?? days.map(() => null)).toSpliced(at, 0, priceOf.get(code) ?? null);
  return { days: days.toSpliced(at, 0, date), closes: Object.fromEntries(codes.map((code) => [code, row(code)])) };
}
