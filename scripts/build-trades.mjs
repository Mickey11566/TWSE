// 部署前先算好「回測全部電子股」和「操作單」，存到 public/data/，網頁打開就能直接看
// 用法：npm run build:trades（需要 Node 22.18 以上，才能直接執行 .ts）
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { backtestSide } from '../src/app/@service/backtest.ts';
import { actionDates, applyActions, isResized } from '../src/app/@service/corporate-actions.ts';
import { PLAN_RULES } from '../src/app/@service/plan-rules.ts';
import {
  ELECTRONICS_INDUSTRY_CODES,
  findTripleSignalIndexes,
  HISTORY_PERIOD,
  isCommonStock,
  mergeSameDay,
  parseYahooChart,
  yahooHistoryQuery,
} from '../src/app/@service/triple-signal.ts';
import { keepWeeksFor, mergeChips, updateChips } from './chips.mjs';
import { addCloses, CLOSES_FILES, joinCloses, keepClosesFrom, newListings, splitCloses } from './closes.mjs';
import { updateHolidays } from './holidays.mjs';
import { loadOtcBars, loadUpcoming, mergeActions, pendingActions, updateActions } from './official-actions.mjs';
import { applyQuotes, closedDates, fillPreviousCloses, loadQuotes, loadTradingDays, markedExDates, MIN_LISTED, missingDates, newestDate, readSeed, toRows, tradedDates } from './official-quotes.mjs';
import { hasBook, isGone, neededCodes } from './plan-book.mjs';
import { buildPlan } from './plan.mjs';
import { mergeBase, newerRevenue, shiftMonth, updateRevenue } from './revenue.mjs';
import { runAll } from './run-all.mjs';
import { buildCompare } from './strategy-compare.mjs';

const OUT = new URL('../public/data/', import.meta.url);
const LIVE = 'https://twse-screener.pages.dev/data/';
const TRADES_FILE = 'triple-trades.json'; // 三條件入選紀錄
const PLAN_FILE = 'plan.json'; // 操作單
const CLOSED_FILE = 'closed-days.json'; // Yahoo 多列的休市日，網頁自己抓股價時也要拿掉
const QUOTES_FILE = 'quotes.json'; // 證交所每天的行情（上市電子股和 0050），只給下一次部署用
const QUOTES_FROM = '2026/12/01'; // 從這天起，每個交易日都要有；更早的只有 quotes-seed.json 裡那幾天
const ACTIONS_FILE = 'actions.json'; // 官方除權息、減資的參考價，用來核對 Yahoo 的還原股價
/** 籌碼歷史（每週一筆）和營收歷史（每月一筆）的檔名；線上沒有時，從 scripts/ 裡同名的 -seed.json 開始補 */
const CHIPS_FILE = 'chips.json'; // 上市電子股，操作單和持股健檢用
const CHIPS_OTHERS_FILE = 'chips-others.json'; // 上市其他產業，只有持股健檢用
const CHIPS_OTC_FILE = 'chips-otc.json'; // 上櫃，只有持股健檢用
const REVENUE_FILE = 'revenue.json';
const REVENUE_OTHERS_FILE = 'revenue-others.json';
const REVENUE_OTC_FILE = 'revenue-otc.json';
const CHECKUP_KEEP_MONTHS = 15; // 只有持股健檢用的籌碼、官方收盤價留多久；持股健檢只看買進以後的
const STOCK_NAMES = 'https://mickey11566.github.io/tw-institutional-stocker/data/stock_three_inst_latest.json'; // 上市、上櫃的股票清單
const TWSE = 'https://openapi.twse.com.tw/v1';
const OTC_COMPANIES = 'https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O'; // 上櫃公司清單，用來看哪天上櫃
const YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart';
const YAHOO_BACKUP = YAHOO.replace('query1', 'query2');
const MAX_FAILED_RATE = 0.1; // 超過一成抓不到就不採用
const MAX_MISSING_RATE = 0.01; // 超過 1% 抓不到，排名可能是錯的，操作單先不叫人買
const headers = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
};

/** 抓資料，失敗時隔 waitMs 再試；read 決定要讀成 JSON 還是文字 */
async function get(url, read, retries, timeoutMs = 20_000, waitMs = 1500) {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await read(res);
  } catch (e) {
    if (retries === 0) throw new Error(`${url} ${e.message}`);
    await new Promise((r) => setTimeout(r, waitMs));
    return get(url, read, retries - 1, timeoutMs, waitMs);
  }
}
const getJson = (url, retries = 2) => get(url, (res) => res.json(), retries);
const getText = (url, retries = 2) => get(url, (res) => res.text(), retries);
/** 證交所的行情一定要拿到，而且忙的時候要等十幾秒，所以多等、多試幾次 */
const getOfficial = (url) => get(url, (res) => res.json(), 3, 45_000, 6000);
/**
 * 讀線上的檔案；還沒有這個檔時是 null（這個網站找不到檔案會回傳首頁，不是 404）
 * 連不上會丟出錯誤，不能當成沒有：操作單的帳本只存在線上，當成沒有就會從頭模擬，已經公布的買賣全部被改掉
 */
async function getLive(file) {
  const text = await get(LIVE + file, (res) => res.text(), 4, 30_000, 5000);
  return text.trimStart().startsWith('<') ? null : JSON.parse(text);
}
/** 同一個網址只抓一次；電子股和其他產業用的是同一份報表。isFresh 是上次拿到錯的，要重抓 */
const once = (load) => {
  const loaded = new Map();
  return (url, isFresh = false) => (!isFresh && loaded.get(url)) || loaded.set(url, load(url)).get(url);
};
const getReport = once((url) => getJson(url, 1));
const getReportText = once(getText);

/**
 * 上市個股，不含 ETF；electronics 是電子股（和網頁的篩選條件相同），others 是其他產業
 * 用公司清單，不看當天有沒有報價：停牌或沒成交的那天如果拿掉，它的入選紀錄和模擬持股會憑空消失
 */
async function listedStocks() {
  const [quotes, companies] = await Promise.all([
    getJson(`${TWSE}/exchangeReport/STOCK_DAY_ALL`),
    getJson(`${TWSE}/opendata/t187ap03_L`),
  ]);
  const nameOf = new Map(quotes.map((q) => [q.Code, q.Name]));
  const industryOf = new Map(companies.map((c) => [c.公司代號.trim(), c.產業別]));
  for (const c of companies) listedOn.set(c.公司代號.trim(), slashed(c.上市日期));
  const isElectronic = (stock) => ELECTRONICS_INDUSTRY_CODES.includes(industryOf.get(stock.code));
  const stocks = companies
    .map((c) => ({ code: c.公司代號.trim(), name: nameOf.get(c.公司代號.trim()) ?? c.公司簡稱 }))
    .filter((s) => isCommonStock(s.code));
  return { electronics: stocks.filter(isElectronic), others: stocks.filter((s) => !isElectronic(s)) };
}

/** 20261221 → 2026/12/21 */
const slashed = (day) => day.trim().replace(/^(\d{4})(\d{2})(\d{2})$/, '$1/$2/$3');
/** 代號 → 官方名單寫的上市日期；listedStocks() 讀到公司清單時順便記下來 */
const listedOn = new Map();

/** 上櫃個股的代號；抓不到就只更新歷史檔裡原本有的 */
async function otcCodes() {
  const stocks = await getJson(STOCK_NAMES).catch(() => []);
  return stocks.filter((s) => s.market === 'TPEX' && isCommonStock(s.code)).map((s) => s.code);
}

/** 台灣時間的今天；14:00 前還沒收盤完成，今天的 K 棒不能用 */
const twNow = new Date(Date.now() + 8 * 3600_000).toISOString();
const today = twNow.slice(0, 10).replaceAll('-', '/');
const unfinishedDay = twNow.slice(11, 13) < '14' ? today : null;
/** 只有持股健檢用的資料，從這天開始留 */
const checkupFrom = `${shiftMonth(today.slice(0, 7), -CHECKUP_KEEP_MONTHS)}/01`;

/** 操作單的模擬起點固定，所以股價至少要抓到起點的前一年（算一年高點用） */
const earliest = Date.UTC(Number(PLAN_RULES.simulateFrom.slice(0, 4)) - HISTORY_PERIOD.warmupYears, 0, 1);

const getChart = async (code) => {
  const path = `/${code}.TW?${yahooHistoryQuery(Date.now(), earliest)}`;
  return mergeSameDay(await getJson(YAHOO + path).catch((e) => (e.message.endsWith('HTTP 404') ? Promise.reject(e) : getJson(YAHOO_BACKUP + path, 0))));
};

let officialQuotes = new Map(); // 證交所的行情：日期 → 代號 → 行情；有的日子就不用 Yahoo 的
let seedQuotes = new Map(); // 其中內建的那部分，不用再存到線上
let closedDays = []; // Yahoo 多列的休市日
let openDays = []; // 官方的交易日，2020/12/25 起每一天都有
let actions = null; // 官方除權息、減資
let marked = new Map(); // 這次抓的官方行情，前一天收盤價還沒補上的：用來看哪幾檔標成除權息

/**
 * 看天天都有成交的幾檔，就知道 Yahoo 漏掉或多出哪幾天；再把還沒存過的交易日、最新一天的官方行情抓下來
 * 有任何一天抓不到就丟出錯誤，整個先沿用線上的：少一天，出場價就會算錯（2026/12/21 少了的話，天鈺會從 162.36 變成 160.72）
 * @returns 最新一個交易日
 */
async function checkYahooDates() {
  const [market, ...others] = await Promise.all(['0050', '2330', '2317'].map((code) => getChart(code).catch(() => null)));
  const charts = [market, ...others].filter(Boolean);
  if (!market || charts.length < 2) throw new Error('0050 或台積電的股價抓不到，沒辦法核對日期');
  seedQuotes = readSeed(await readJson('quotes-seed.json'));
  const stored = new Map([...seedQuotes, ...readSeed((await getLive(QUOTES_FILE))?.days ?? {})]);
  const month = today.slice(0, 7);
  const past = [...stored.keys(), ...tradedDates(charts).traded].filter((date) => date < today); // 今天的，清單傍晚不一定列出來
  const tradingDays = await loadTradingDays([shiftMonth(month, -1), month], getOfficial, (m) => past.some((date) => date.startsWith(m)));
  const absent = tradingDays.filter((date) => date >= QUOTES_FROM);
  const dates = [...new Set([...charts.flatMap((chart) => missingDates(chart, tradingDays)), ...absent])].filter((date) => !stored.has(date)).sort();
  if (dates.length) console.log(`補抓 ${dates.join('、')} 的證交所行情`);
  // 交易日清單傍晚不一定列出今天了，所以收盤後直接問今天的；休市的話證交所會說沒資料
  const latest = [...tradingDays.slice(-1), ...(unfinishedDay ? [] : [today])];
  openDays = [...(await readJson('trading-days-seed.json')), ...stored.keys(), ...tradingDays];
  const wanted = [...new Set([...dates, ...latest])].sort();
  // 已經存過的再抓一次，只是看有沒有更正；抓不到就用存下來的，不用整晚不更新
  const isIncomplete = (date) => date >= QUOTES_FROM && [...stored.get(date).values()].some((quote) => quote.volume === null); // 那天的鉅額交易沒抓到，成交量不知道
  const recheck = [...stored.keys()].filter((date) => wanted.includes(date) || isIncomplete(date)).sort();
  const again = await loadQuotes(recheck, getOfficial, { isOpen }).catch((e) => (console.warn(`::warning::${e.message}，先用上次存的`), new Map()));
  for (const [date, rows] of again) for (const [code, quote] of rows) quote.volume ??= stored.get(date).get(code)?.volume ?? null;
  const loaded = new Map([...again, ...(await loadQuotes(wanted.filter((date) => !stored.has(date)), getOfficial, { isOpen }))]);
  officialQuotes = new Map([...stored, ...loaded]);
  marked = new Map([...loaded].map(([date, rows]) => [date, new Map([...rows].map(([code, quote]) => [code, { ...quote }]))]));
  openDays = [...new Set([...openDays, ...loaded.keys()])].sort();
  closedDays = closedDates(charts, openDays);
  if (closedDays.length) console.log(`Yahoo 多列了休市日 ${closedDays.join('、')}，不算交易日`);
  // Yahoo 的 0050 有時會缺最新一天（2026/12/21），那天的股價會用證交所的補上，所以除權息也要抓到那天
  const newest = [...officialQuotes.keys(), newestDate(market, [...closedDays, unfinishedDay])].sort().at(-1);
  if (!officialQuotes.has(newest)) throw new Error(`證交所還沒有 ${newest} 的行情`);
  return newest;
}

/** 確定有開盤的日子 */
const isOpen = (date) => openDays.includes(date);
/** 某一天的官方行情：代號 → { open, high, low, close }；上市、上櫃各一份，同一天只抓一次 */
const listedBars = once(async (date) => {
  const kept = officialQuotes.get(date); // 存下來的只有電子股，少很多檔就重抓整天的
  return (kept?.size > MIN_LISTED ? kept : (await loadQuotes([date], getOfficial, { isOpen })).get(date)) ?? new Map();
});
const otcBars = once((date) => loadOtcBars(date, getOfficial));
/** 只要收盤價：代號 → 收盤價 */
const closesOf = (bars) => async (date) => new Map([...(await bars(date))].map(([code, { close }]) => [code, close]));

/** 上櫃公司哪天上櫃；抓不到就沿用上一次的 */
async function otcListedOn() {
  const companies = await getJson(OTC_COMPANIES).catch(() => []);
  return companies.map((c) => [c.SecuritiesCompanyCode, slashed(c.DateOfListing)]);
}

/** 網頁用的官方收盤價：內建的接上線上那份，再補上還沒有的交易日；某一天抓不到就先沒有那天，下次再補 */
async function saveCloses(newest) {
  const live = joinCloses(await Promise.all(CLOSES_FILES.map(getLive)));
  const seed = await readSeedOf('closes.json');
  const base = live?.days.at(-1) >= seed.days.at(-1) ? live : seed;
  let closes = keepClosesFrom(base.recentDays?.length ? base : { ...base, recentDays: seed.recentDays, recent: seed.recent }, checkupFrom);
  const missing = [...new Set([...openDays, newest])].filter((date) => date > closes.days[0] && date <= newest && !closes.days.includes(date));
  for (const date of missing.sort()) {
    try {
      closes = addCloses(closes, date, new Map([...(await listedBars(date)), ...(await otcBars(date))]));
    } catch (e) {
      console.warn(`::warning::持股健檢的官方收盤價先少 ${date} 這天：${e.message}`);
    }
  }
  const listed = { ...closes.listed, ...newListings(closes, new Map([...listedOn, ...(await otcListedOn())])) };
  for (const [i, file] of splitCloses({ ...closes, listed }).entries()) await save(CLOSES_FILES[i], file);
}

/**
 * 官方除權息、減資：線上那份（或內建的）補到 to 這天。上市的抓不到就丟出錯誤，整個先沿用線上的：
 * 少了那天的配息或減資，股價會變成假的大跌，可能誤判成跌破出場價。上櫃的只有持股健檢用，抓不到就先用舊的
 */
async function loadActions(to) {
  const saved = mergeActions(await readSeedOf(ACTIONS_FILE), await getLive(ACTIONS_FILE));
  const listed = await updateActions(saved, 'TWSE', to, { getJson: getOfficial, tradingDays: openDays, closesOf: closesOf(listedBars) });
  const all = await updateActions(listed, 'TPEX', to, { getJson: getOfficial, tradingDays: openDays, closesOf: closesOf(otcBars) }).catch((e) => {
    console.warn(`::warning::上櫃的除權息先用舊的（到 ${listed.through.TPEX}）：${e.message}`);
    return listed;
  });
  const tradedBefore = (date, code) => officialQuotes.get(openDays.findLast((d) => d < date))?.has(code);
  const isSure = (date, code) => tradedBefore(date, code) || [saved.upcoming, saved.pending].some((list) => list?.[date]?.includes(code));
  const otcEx = await otcBars(to).then((bars) => markedExDates(new Map([[to, bars]])), () => ({}));
  const before = saved.pending?.[to] ? { [to]: saved.pending[to] } : {}; // 同一天再更新一次，這次可能沒有重抓行情
  const pending = pendingActions(all, markedExDates(marked, isSure), otcEx, before);
  for (const [date, codes] of Object.entries(pending)) console.warn(`::warning::${date} 除權息的 ${codes.join('、')}，官方結果還沒列出來，先照 Yahoo 扣的算`);
  return { ...all, pending, upcoming: await loadUpcoming(to, getReport) };
}

/** 抓一檔的股價；剛上市、資料不足時回傳 null */
async function loadHistory(code) {
  const chart = applyActions(applyQuotes(await getChart(code), code, officialQuotes), code, 'TWSE', actions);
  const history = parseYahooChart(chart, closedDays);
  if (!history) return null;
  if (history.fullDates.at(-1) === unfinishedDay) {
    for (const v of Object.values(history)) if (Array.isArray(v)) v.pop();
  }
  return { ...history, actions: actionDates(code, actions) };
}

/** 一檔股票的三條件回測（作多、作空） */
async function backtest({ code, name }) {
  const history = await loadHistory(code);
  if (!history) return null;
  // 上市以前是興櫃或上櫃的股價，不能當成上市電子股的買賣
  const since = listedOn.get(code) ?? '';
  const trades = ['LONG', 'SHORT']
    .flatMap((side) => backtestSide(code, name, history, findTripleSignalIndexes(history, side), side))
    .filter((t) => (t.entryDate ?? t.signalDate) >= since);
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

/** 正在被處置的股票：代號 → 處置到哪一天；抓不到就回傳 undefined，網頁會提醒自己查 */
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
    return undefined;
  }
  return result;
}

const readJson = async (file) => JSON.parse(await readFile(new URL(`./${file}`, import.meta.url), 'utf8'));
const readSeedOf = (file) => readJson(file.replace('.json', '-seed.json'));

/** 籌碼歷史：內建的接上線上那份，再補到上一週；證交所抓不到就先用舊的。startDate 是要算得到狀態的第一天 */
async function loadChips(file, codes, tradingDates, startDate, market) {
  const live = await getLive(file);
  const chips = await updateChips(mergeChips(live, await readSeedOf(file)), { codes, tradingDates, today, getJson: getReport, market });
  return keepWeeksFor(chips, startDate);
}

/** 營收歷史：從線上那份（或內建的）接著補到最新一個月；抓不到就先用舊的 */
async function loadRevenue(file, codes, market) {
  const [live, seed] = [await getLive(file), await readSeedOf(file)];
  return updateRevenue({ ...newerRevenue(live, seed), base: mergeBase(seed, live) }, { codes, today, getText: getReportText, getJson: getReport, market });
}

/** 操作單和持股健檢用的籌碼、營收；某一份算不出來就沿用線上的，不影響其他的 */
async function saveRecords(electronics, others, tradingDates) {
  const codes = (stocks) => stocks.map((s) => s.code);
  const otc = await otcCodes();
  const chips = await saveOrKeepLive(CHIPS_FILE, 'weeks', () => loadChips(CHIPS_FILE, codes(electronics), tradingDates, PLAN_RULES.simulateFrom, 'TWSE'));
  const revenue = await saveOrKeepLive(REVENUE_FILE, 'months', () => loadRevenue(REVENUE_FILE, codes(electronics), 'TWSE'));
  await saveOrKeepLive(CHIPS_OTHERS_FILE, 'weeks', () => loadChips(CHIPS_OTHERS_FILE, codes(others), tradingDates, checkupFrom, 'TWSE'));
  await saveOrKeepLive(REVENUE_OTHERS_FILE, 'months', () => loadRevenue(REVENUE_OTHERS_FILE, codes(others), 'TWSE'));
  await saveOrKeepLive(CHIPS_OTC_FILE, 'weeks', () => loadChips(CHIPS_OTC_FILE, otc, tradingDates, checkupFrom, 'TPEX'));
  await saveOrKeepLive(REVENUE_OTC_FILE, 'months', () => loadRevenue(REVENUE_OTC_FILE, otc, 'TPEX'));
  return { chips, revenue };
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
  const { electronics: stocks, others } = await listedStocks();
  if (stocks.length < 100) throw new Error(`電子股清單只有 ${stocks.length} 檔，不正常`);
  const newest = await checkYahooDates();
  actions = await loadActions(newest);
  // 還沒確認是不是配股的也不補：補錯會存下來，隔天官方列出來時會重複換算
  fillPreviousCloses(officialQuotes, QUOTES_FROM, (date, code) => isResized(code, date, actions) || actions.pending?.[date]?.includes(code));

  const [live, liveTrades] = await Promise.all([PLAN_FILE, TRADES_FILE].map(getLive));
  if (stocks.length < (liveTrades?.total ?? 0) * (1 - MAX_FAILED_RATE)) throw new Error(`電子股清單只有 ${stocks.length} 檔，上次有 ${liveTrades.total} 檔`);
  const known = new Set([live?.holdings, live?.rebound?.holdings, live?.candidates, live?.closed, liveTrades?.trades].flatMap((list) => list ?? []).map((t) => t.code));
  // 操作單手上的股票，就算從上市名單消失也要繼續抓，才知道是下市還是一時沒列出來
  const held = new Map((hasBook(live) ? live.book.positions : []).map((p) => [p.code, p]));
  const listed = new Set(stocks.map((s) => s.code));
  const unlisted = [...held.keys()].filter((code) => !listed.has(code)).map((code) => ({ code, name: [...live.holdings, ...live.rebound.holdings].find((h) => h.code === code).name }));
  const results = [];
  const offList = [];
  const failed = await runAll([...stocks, ...unlisted], async (stock) => {
    const result = await backtest(stock);
    if (result) (listed.has(stock.code) ? results : offList).push(result);
    else if (known.has(stock.code)) throw new Error('Yahoo 沒有給股價'); // 以前有的突然沒有，是沒抓到；剛上市的才是資料不足
  });
  for (const { item, error } of failed) console.warn(`::warning::${item.code} ${item.name} 失敗：${error.message}`);

  if (failed.length > stocks.length * MAX_FAILED_RATE) throw new Error(`${failed.length}/${stocks.length} 檔抓不到股價`);
  const dataDate = results.map((r) => r.history.fullDates.at(-1)).sort().at(-1) ?? '';
  // 寧可維持原樣，也不要讓網頁的資料往回退
  if (live?.dataDate > dataDate) throw new Error(`股價只到 ${dataDate}，線上已經是 ${live.dataDate}`);
  // 暫時抓不到的先沿用線上的紀錄，才不會憑空消失；404 是 Yahoo 已經沒有這檔，不用等
  const lost = new Set(failed.filter(({ item, error }) => known.has(item.code) && !error.message.endsWith('HTTP 404')).map(({ item }) => item.code));
  const trades = [...results.flatMap((r) => r.trades), ...(liveTrades?.trades ?? []).filter((t) => lost.has(t.code))];
  trades.sort((a, b) => b.signalDate.localeCompare(a.signalDate) || a.code.localeCompare(b.code));
  const [market, noShortSelling, restricted] = await Promise.all([
    loadHistory('0050').catch(() => null),
    noShortCodes(stocks),
    restrictedStocks(),
  ]);
  const info = { generatedAt: new Date().toISOString(), dataDate };
  // 404 是 Yahoo 沒有這檔：剛上市的、已經下市的不算；上市很久還在交易的突然沒有，就是抓不到
  const isGoneFromYahoo = ({ item, error }) => error.message.endsWith('HTTP 404') && (!listed.has(item.code) || (listedOn.get(item.code) ?? '') > `${shiftMonth(dataDate.slice(0, 7), -2)}/01`);
  const missing = failed.filter((f) => !isGoneFromYahoo(f)).length;
  console.log(`股價到 ${dataDate}，${stocks.length} 檔（失敗 ${failed.length}），${trades.length} 筆紀錄`);
  await save(CLOSED_FILE, { days: closedDays });
  await save(ACTIONS_FILE, actions);
  const kept = new Set([...stocks.map((s) => s.code), ...held.keys(), '0050']);
  const newDays = [...officialQuotes].filter(([date]) => date >= QUOTES_FROM && !seedQuotes.has(date)).sort();
  await save(QUOTES_FILE, { days: Object.fromEntries(newDays.map(([date, quotes]) => [date, toRows(quotes, kept)])) });
  await saveCloses(newest);
  await save(TRADES_FILE, { ...info, total: stocks.length, failed: missing, trades, noShortSelling, compare: compareStrategies(results, market) });
  const { chips, revenue } = await saveRecords(stocks, others, market?.fullDates ?? []);
  await saveOrKeepLive(PLAN_FILE, 'holdings', async () => {
    if (market?.fullDates.at(-1) !== dataDate) throw new Error(`0050 還沒有 ${dataDate} 的股價`);
    if (!chips || !revenue) throw new Error('沒有籌碼或營收資料');
    // 接著帳本算時，手上的和昨晚要買的一定要有股價（下市的除外）；從頭模擬時少任何一檔，買賣都會不同（年化差到 3 個百分點）。先不重算，下次部署再試
    const isTraded = (code) => [...officialQuotes].some(([date, quotes]) => date > live.dataDate && quotes.has(code));
    const must = hasBook(live) ? neededCodes(live, dataDate, isTraded) : lost;
    // 同一天再更新一次，抓不到的反而變多：沿用線上那份，不能把已經公布的買單收回來
    if (hasBook(live) && live.dataDate === dataDate && missing > (live.missing ?? 0)) throw new Error(`這次有 ${missing} 檔抓不到，線上那份只有 ${live.missing ?? 0} 檔`);
    const companies = new Set([...stocks, ...others].map((s) => s.code));
    const isDelisted = (code) => held.has(code) && !companies.has(code) && isGone(held.get(code), market.fullDates); // 還在上市名單裡的只是抓不到，不能當成下市
    const needed = failed.map(({ item }) => item).filter(({ code }) => must.has(code) && !isDelisted(code));
    if (needed.length) throw new Error(`${needed.map((s) => `${s.code} ${s.name}`).join('、')} 抓不到股價`);
    // 從上市名單消失，又很久沒有成交的，就是下市了
    const stillTraded = offList.filter((r) => !isGone({ seen: r.history.fullDates.at(-1) }, market.fullDates));
    console.log(`籌碼到 ${chips.weeks.at(-1)} 那週，共 ${chips.weeks.length} 週；營收到 ${revenue.months.at(-1)}`);
    const plan = buildPlan([...results, ...stillTraded], market, restricted, chips, revenue, live, { isBuyPaused: missing > stocks.length * MAX_MISSING_RATE });
    for (const { code, name, before, after } of plan.book.changed) console.warn(`::warning::${code} ${name} 以前的資料被修正過，出場價從 ${before} 變成 ${after}`);
    // 成績是從頭模擬 100 次算的，少任何一檔都會差一點，所以沿用上一次的
    return { ...info, ...plan, missing, isRestrictedUnknown: !restricted, ...(lost.size && { stats: live.stats }) };
  });
}

async function save(file, data) {
  await mkdir(OUT, { recursive: true });
  await writeFile(new URL(file, OUT), JSON.stringify(data));
}

/**
 * 算不出來不能擋住網站部署：沿用線上上一次的結果；線上本來就沒有就刪掉檔案，網頁會顯示讀不到
 * 連線上的都讀不到就丟出錯誤，這次不部署：少了檔案的網站會把線上那份蓋掉，帳本就不見了
 * @param key 檔案裡一定有的欄位，用來確認格式
 * @returns 存下來的資料；都沒有就是 null
 */
async function saveOrKeepLive(file, key, create) {
  try {
    const data = await create();
    await save(file, data);
    return data;
  } catch (e) {
    console.warn(`::warning::${file} 算不出來，改用線上舊結果：${e.message}`);
    const live = await getLive(file);
    if (live?.[key]) {
      await save(file, live);
      return live;
    }
    console.warn(`::warning::線上也沒有 ${file}`);
    await rm(new URL(file, OUT), { force: true });
    return null;
  }
}

await updateHolidays(Number(today.slice(0, 4)), getJson).catch((e) => console.warn(`::warning::休市日沒更新，用原本的：${e.message}`));
try {
  await build();
} catch (e) {
  const fail = () => Promise.reject(e);
  await saveOrKeepLive(CLOSED_FILE, 'days', fail);
  await saveOrKeepLive(ACTIONS_FILE, 'through', fail);
  await saveOrKeepLive(QUOTES_FILE, 'days', fail);
  for (const file of CLOSES_FILES) await saveOrKeepLive(file, 'days', fail);
  await saveOrKeepLive(TRADES_FILE, 'trades', fail);
  await saveOrKeepLive(PLAN_FILE, 'holdings', fail);
  for (const file of [CHIPS_FILE, CHIPS_OTHERS_FILE, CHIPS_OTC_FILE]) await saveOrKeepLive(file, 'weeks', fail);
  for (const file of [REVENUE_FILE, REVENUE_OTHERS_FILE, REVENUE_OTC_FILE]) await saveOrKeepLive(file, 'months', fail);
}
