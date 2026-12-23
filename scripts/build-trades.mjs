// 部署前先算好「回測全部電子股」，存成 public/data/triple-trades.json，網頁打開就能直接看
// 用法：npm run build:trades（需要 Node 22.18 以上，才能直接執行 .ts）
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { backtestSide } from '../src/app/@service/backtest.ts';
import {
  ELECTRONICS_INDUSTRY_CODES,
  findTripleSignalIndexes,
  isCommonStock,
  parseYahooChart,
  yahooHistoryQuery,
} from '../src/app/@service/triple-signal.ts';
import { buildCompare } from './strategy-compare.mjs';

const OUT = new URL('../public/data/triple-trades.json', import.meta.url);
const LIVE = 'https://twse-screener.pages.dev/data/triple-trades.json';
const TWSE = 'https://openapi.twse.com.tw/v1';
const YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart';
const MAX_FAILED_RATE = 0.1; // 超過一成抓不到就不採用
const headers = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
};

/** 抓 JSON，失敗時最多重試 2 次 */
async function getJson(url, retries = 2) {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (e) {
    if (retries === 0) throw new Error(`${url} ${e.message}`);
    await new Promise((r) => setTimeout(r, 1500));
    return getJson(url, retries - 1);
  }
}

/** 上市電子股，不含 ETF（和網頁的篩選條件相同） */
async function electronicStocks() {
  const [quotes, companies] = await Promise.all([
    getJson(`${TWSE}/exchangeReport/STOCK_DAY_ALL`),
    getJson(`${TWSE}/opendata/t187ap03_L`),
  ]);
  const codes = new Set(
    companies.filter((c) => ELECTRONICS_INDUSTRY_CODES.includes(c.產業別)).map((c) => c.公司代號.trim()),
  );
  return quotes
    .filter((q) => isCommonStock(q.Code) && codes.has(q.Code) && Number(q.ClosingPrice) > 0)
    .map((q) => ({ code: q.Code, name: q.Name }));
}

/** 台灣時間的今天；14:00 前還沒收盤完成，今天的 K 棒不能用 */
const twNow = new Date(Date.now() + 8 * 3600_000).toISOString();
const unfinishedDay = twNow.slice(11, 13) < '14' ? twNow.slice(0, 10).replaceAll('-', '/') : null;

/** 抓一檔的股價並跑三條件回測（作多、作空） */
async function backtest({ code, name }) {
  const history = parseYahooChart(
    await getJson(`${YAHOO}/${code}.TW?${yahooHistoryQuery()}`),
  );
  if (!history) return null; // 剛上市，資料不足
  if (history.fullDates.at(-1) === unfinishedDay) {
    for (const v of Object.values(history)) if (Array.isArray(v)) v.pop();
  }
  const trades = ['LONG', 'SHORT'].flatMap((side) =>
    backtestSide(code, name, history, findTripleSignalIndexes(history, side), side),
  );
  return { code, name, history, trades };
}

/** 0050 還原股價（含息），當作大盤對照 */
async function marketHistory() {
  const history = parseYahooChart(await getJson(`${YAHOO}/0050.TW?${yahooHistoryQuery()}`));
  return { dates: history.fullDates, closes: history.closes.map((c, i) => c * history.adjusts[i]) };
}

/** 今天不能融券的股票（停券，或融券限額是 0）；抓不到就不標示 */
async function noShortCodes(stocks) {
  try {
    const rows = await getJson(`${TWSE}/exchangeReport/MI_MARGN`);
    const available = new Set(
      rows.filter((r) => Number(r.融券限額) > 0 && !r.註記?.includes('X')).map((r) => r.股票代號),
    );
    if (available.size < 500) throw new Error(`只有 ${available.size} 檔可融券，不正常`);
    return stocks.map((s) => s.code).filter((code) => !available.has(code));
  } catch (e) {
    console.warn(`::warning::融券資料抓不到，網頁先不標示停券：${e.message}`);
    return undefined;
  }
}

/** 策略對照只是輔助資訊，算不出來就不顯示，不影響入選紀錄 */
async function compareStrategies(results) {
  try {
    return buildCompare(results, await marketHistory());
  } catch (e) {
    console.warn(`::warning::策略對照算不出來，網頁會先不顯示：${e.message}`);
    return undefined;
  }
}

async function build() {
  const stocks = await electronicStocks();
  if (stocks.length < 100) throw new Error(`電子股清單只有 ${stocks.length} 檔，不正常`);

  const results = [];
  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < stocks.length) {
      const stock = stocks[next++];
      try {
        const result = await backtest(stock);
        if (result) results.push(result);
      } catch (e) {
        failed++;
        console.warn(`${stock.code} ${stock.name} 失敗：${e.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));

  if (failed > stocks.length * MAX_FAILED_RATE) throw new Error(`${failed}/${stocks.length} 檔抓不到股價`);
  const dataDate = results.map((r) => r.history.fullDates.at(-1)).sort().at(-1) ?? '';
  const trades = results.flatMap((r) => r.trades);
  trades.sort((a, b) => b.signalDate.localeCompare(a.signalDate) || a.code.localeCompare(b.code));
  const [compare, noShortSelling] = await Promise.all([compareStrategies(results), noShortCodes(stocks)]);
  return { generatedAt: new Date().toISOString(), dataDate, total: stocks.length, failed, trades, noShortSelling, compare };
}

async function save(data) {
  await mkdir(new URL('.', OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(data));
  console.log(`股價到 ${data.dataDate}，${data.total} 檔（失敗 ${data.failed}），${data.trades.length} 筆紀錄`);
}

try {
  await save(await build());
} catch (e) {
  // 回測失敗不能擋住網站部署：沿用線上上一次的結果
  console.warn(`::warning::回測失敗，改用線上舊結果：${e.message}`);
  try {
    const live = await getJson(LIVE);
    if (!Array.isArray(live.trades)) throw new Error('格式不對');
    await save(live);
  } catch (e2) {
    console.warn(`::warning::線上也沒有舊結果，網頁會改用瀏覽器自己抓：${e2.message}`);
    await rm(OUT, { force: true });
  }
}
