// 部署前先算好「回測全部電子股」和「操作單」，存到 public/data/，網頁打開就能直接看
// 用法：npm run build:trades（需要 Node 22.18 以上，才能直接執行 .ts）
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { backtestSide } from '../src/app/@service/backtest.ts';
import { PLAN_RULES } from '../src/app/@service/plan-rules.ts';
import {
  ELECTRONICS_INDUSTRY_CODES,
  findTripleSignalIndexes,
  HISTORY_PERIOD,
  isCommonStock,
  parseYahooChart,
  yahooHistoryQuery,
} from '../src/app/@service/triple-signal.ts';
import { keepWeeksFor, newerChips, updateChips } from './chips.mjs';
import { fillMissing, loadQuotes, missingDates } from './official-quotes.mjs';
import { buildPlan } from './plan.mjs';
import { newerRevenue, updateRevenue } from './revenue.mjs';
import { buildCompare } from './strategy-compare.mjs';

const OUT = new URL('../public/data/', import.meta.url);
const LIVE = 'https://twse-screener.pages.dev/data/';
const TRADES_FILE = 'triple-trades.json'; // 三條件入選紀錄
const PLAN_FILE = 'plan.json'; // 操作單
const CHIPS_FILE = 'chips.json'; // 操作單用的籌碼歷史，每週一筆
const CHIPS_SEED = new URL('./chips-seed.json', import.meta.url); // 線上沒有籌碼歷史時，從這份開始補
const REVENUE_FILE = 'revenue.json'; // 操作單用的營收歷史，每月一筆
const REVENUE_SEED = new URL('./revenue-seed.json', import.meta.url); // 線上沒有營收歷史時，從這份開始補
const TWSE = 'https://openapi.twse.com.tw/v1';
const YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart';
const MAX_FAILED_RATE = 0.1; // 超過一成抓不到就不採用
const headers = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
};

/** 抓資料，失敗時最多重試 2 次；read 決定要讀成 JSON 還是文字 */
async function get(url, read, retries) {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await read(res);
  } catch (e) {
    if (retries === 0) throw new Error(`${url} ${e.message}`);
    await new Promise((r) => setTimeout(r, 1500));
    return get(url, read, retries - 1);
  }
}
const getJson = (url, retries = 2) => get(url, (res) => res.json(), retries);
const getText = (url, retries = 2) => get(url, (res) => res.text(), retries);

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

/** 操作單的模擬起點固定，所以股價至少要抓到起點的前一年（算一年高點用） */
const earliest = Date.UTC(Number(PLAN_RULES.simulateFrom.slice(0, 4)) - HISTORY_PERIOD.warmupYears, 0, 1);

const getChart = (code) => getJson(`${YAHOO}/${code}.TW?${yahooHistoryQuery(Date.now(), earliest)}`);

/** Yahoo 漏掉的日子，先抓好證交所的行情；看 0050 和台積電就知道漏了哪幾天。抓不到就照 Yahoo 的 */
async function loadMissingQuotes() {
  try {
    const charts = await Promise.all(['0050', '2330'].map(getChart));
    const dates = [...new Set(charts.flatMap(missingDates))].sort();
    if (dates.length) console.log(`Yahoo 漏掉 ${dates.join('、')}，用證交所行情補上`);
    return await loadQuotes(dates, getJson);
  } catch (e) {
    console.warn(`::warning::證交所行情抓不到，Yahoo 漏掉的日子補不了：${e.message}`);
    return new Map();
  }
}
let missingQuotes = new Map();

/** 抓一檔的股價；剛上市、資料不足時回傳 null */
async function loadHistory(code) {
  const history = parseYahooChart(fillMissing(await getChart(code), code, missingQuotes));
  if (history?.fullDates.at(-1) === unfinishedDay) {
    for (const v of Object.values(history)) if (Array.isArray(v)) v.pop();
  }
  return history;
}

/** 一檔股票的三條件回測（作多、作空） */
async function backtest({ code, name }) {
  const history = await loadHistory(code);
  if (!history) return null;
  const trades = ['LONG', 'SHORT'].flatMap((side) =>
    backtestSide(code, name, history, findTripleSignalIndexes(history, side), side),
  );
  return { code, name, history, trades };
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

/** 正在被處置的股票：代號 → 處置到哪一天；抓不到就不標示 */
async function restrictedStocks() {
  const result = new Map();
  try {
    for (const row of await getJson(`${TWSE}/announcement/punish`)) {
      const [, year, month, day] = /～(\d+)\/(\d+)\/(\d+)/.exec(row.DispositionPeriod) ?? [];
      const until = `${Number(year) + 1911}/${month}/${day}`;
      if (day && until > (result.get(row.Code) ?? '')) result.set(row.Code, until);
    }
  } catch (e) {
    console.warn(`::warning::處置股清單抓不到，網頁先不標示：${e.message}`);
  }
  return result;
}

/** 籌碼歷史：從線上那份（或內建的）接著補到上一週；證交所抓不到就先用舊的 */
async function loadChips(stocks, tradingDates) {
  const live = await getJson(LIVE + CHIPS_FILE).catch(() => null);
  const seed = JSON.parse(await readFile(CHIPS_SEED, 'utf8'));
  const chips = await updateChips(newerChips(live, seed), {
    codes: stocks.map((s) => s.code),
    tradingDates,
    today: twNow.slice(0, 10).replaceAll('-', '/'),
    getJson: (url) => getJson(url, 1),
  });
  return keepWeeksFor(chips, PLAN_RULES.simulateFrom);
}

/** 營收歷史：從線上那份（或內建的）接著補到最新一個月；抓不到就先用舊的 */
async function loadRevenue(stocks) {
  const live = await getJson(LIVE + REVENUE_FILE).catch(() => null);
  const seed = JSON.parse(await readFile(REVENUE_SEED, 'utf8'));
  const codes = stocks.map((s) => s.code);
  return updateRevenue(newerRevenue(live, seed), { codes, today: twNow.slice(0, 10).replaceAll('-', '/'), getText, getJson });
}

/** 策略對照只是輔助資訊，算不出來就不顯示，不影響入選紀錄；market 是 0050 */
function compareStrategies(results, market) {
  try {
    const closes = market.closes.map((c, i) => c * market.adjusts[i]); // 還原股價（含息）
    return buildCompare(results, { dates: market.fullDates, closes });
  } catch (e) {
    console.warn(`::warning::策略對照算不出來，網頁會先不顯示：${e.message}`);
    return undefined;
  }
}

async function build() {
  const stocks = await electronicStocks();
  if (stocks.length < 100) throw new Error(`電子股清單只有 ${stocks.length} 檔，不正常`);
  missingQuotes = await loadMissingQuotes();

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
  // 寧可維持原樣，也不要讓網頁的資料往回退
  const live = await getJson(LIVE + PLAN_FILE).catch(() => null);
  if (live?.dataDate > dataDate) throw new Error(`股價只到 ${dataDate}，線上已經是 ${live.dataDate}`);
  const trades = results.flatMap((r) => r.trades);
  trades.sort((a, b) => b.signalDate.localeCompare(a.signalDate) || a.code.localeCompare(b.code));
  const [market, noShortSelling, restricted] = await Promise.all([
    loadHistory('0050').catch(() => null),
    noShortCodes(stocks),
    restrictedStocks(),
  ]);
  const info = { generatedAt: new Date().toISOString(), dataDate };
  console.log(`股價到 ${dataDate}，${stocks.length} 檔（失敗 ${failed}），${trades.length} 筆紀錄`);
  await save(TRADES_FILE, { ...info, total: stocks.length, failed, trades, noShortSelling, compare: compareStrategies(results, market) });
  await saveOrKeepLive(PLAN_FILE, 'holdings', async () => {
    if (market?.fullDates.at(-1) !== dataDate) throw new Error(`0050 還沒有 ${dataDate} 的股價`);
    const [chips, revenue] = await Promise.all([loadChips(stocks, market.fullDates), loadRevenue(stocks)]);
    await save(CHIPS_FILE, chips);
    await save(REVENUE_FILE, revenue);
    console.log(`籌碼到 ${chips.weeks.at(-1)} 那週，共 ${chips.weeks.length} 週；營收到 ${revenue.months.at(-1)}`);
    return { ...info, ...buildPlan(results, market, restricted, chips, revenue) };
  });
}

async function save(file, data) {
  await mkdir(OUT, { recursive: true });
  await writeFile(new URL(file, OUT), JSON.stringify(data));
}

/** 算不出來不能擋住網站部署：沿用線上上一次的結果；線上也沒有就刪掉檔案，網頁會顯示讀不到 */
async function saveOrKeepLive(file, listKey, create) {
  try {
    await save(file, await create());
  } catch (e) {
    console.warn(`::warning::${file} 算不出來，改用線上舊結果：${e.message}`);
    try {
      const live = await getJson(LIVE + file);
      if (!Array.isArray(live[listKey])) throw new Error('格式不對');
      await save(file, live);
    } catch (e2) {
      console.warn(`::warning::線上也沒有 ${file}：${e2.message}`);
      await rm(new URL(file, OUT), { force: true });
    }
  }
}

try {
  await build();
} catch (e) {
  const fail = () => Promise.reject(e);
  await saveOrKeepLive(TRADES_FILE, 'trades', fail);
  await saveOrKeepLive(PLAN_FILE, 'holdings', fail);
}
