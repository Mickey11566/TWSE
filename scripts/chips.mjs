// 操作單和持股健檢用的籌碼資料：每檔每週一筆「法人買賣超張數」和「融資使用率」，每次部署只補抓新的一週
// 規則的數字在 src/app/@service/plan-rules.ts
import { MAX_MISSING_WEEKS, weekNumber } from '../src/app/@service/chip-history.ts';
import { PLAN_RULES } from '../src/app/@service/plan-rules.ts';
import { checkReportDate, checkRows } from './official-quotes.mjs';

export { dailyChips, weekNumber } from '../src/app/@service/chip-history.ts';

const RULES = PLAN_RULES.chip;
const MIN_ROWS = 500; // 少於這個數字代表報表不完整

/** 格式：{ weeks: [每週最後一個交易日], flow: { 代號: [張] }, margin: { 代號: [千分比] } }；null 代表沒資料 */
export const isChips = (data) =>
  Array.isArray(data?.weeks) && data.weeks.length > 0 && typeof data.flow === 'object' && typeof data.margin === 'object';

/**
 * 內建的歷史（seed）和線上那份（live）接起來：重疊的週用內建的，因為它逐週和官方核對過；線上的只用更新的週和新股票
 * 用「第幾週」對，不用日期對：線上曾把休市的 2026/10/23 當成那週最後一天
 */
export function mergeChips(live, seed) {
  if (!isChips(live)) return seed;
  const numbers = live.weeks.map(weekNumber);
  const newer = live.weeks.filter((_, i) => numbers[i] > weekNumber(seed.weeks.at(-1)));
  const merge = (key) => {
    const pick = (code, weeks) => weeks.map((week) => live[key][code]?.[numbers.indexOf(weekNumber(week))] ?? null);
    const codes = Object.keys({ ...seed[key], ...live[key] });
    return Object.fromEntries(codes.map((code) => [code, [...(seed[key][code] ?? pick(code, seed.weeks)), ...pick(code, newer)]]));
  };
  return { weeks: [...seed.weeks, ...newer], flow: merge('flow'), margin: merge('margin') };
}

/** 已經結束、但歷史檔還沒有的每一週；一週是一個陣列，列出那週的交易日 */
export function missingWeeks(chips, tradingDates, today) {
  const last = weekNumber(chips.weeks.at(-1));
  const weeks = Map.groupBy(tradingDates, weekNumber);
  return [...weeks].filter(([week]) => week > last && week < weekNumber(today)).map(([, days]) => days);
}

const toNumber = (text) => Number(String(text).replaceAll(',', ''));

/** 融資使用率（餘額 ÷ 限額，千分比）；限額是 0 的不能融資，不列 */
const usage = (rows, balance, limit) =>
  new Map(rows.flatMap((r) => (toNumber(r[limit]) > 0 ? [[r[0].trim(), Math.round((toNumber(r[balance]) / toNumber(r[limit])) * 1000)]] : [])));

// ---- 上市：證交所 ----

/** 證交所有正常回應，但那天沒有資料；和連線失敗要分開處理 */
const hasNoData = (report) => /沒有符合條件/.test(report?.stat ?? '');

/** 三大法人週報 → 代號 → 外資＋投信買賣超張數 */
export function parseFlow(report) {
  const parts = [/^外陸資買賣超股數/, /^外資自營商買賣超股數/, /^投信買賣超股數/, /^自營商買賣超股數$/, /^三大法人買賣超股數/];
  const [foreign, foreignDealer, trust, dealer, total] = parts.map((pattern) => (report.fields ?? []).findIndex((f) => pattern.test(f)));
  if ([foreign, foreignDealer, trust, dealer, total].includes(-1) || !(report.data?.length > MIN_ROWS)) throw new Error('法人週報格式不對');
  checkRows(report.data, (r) => [foreign, foreignDealer, trust, dealer].reduce((sum, i) => sum + toNumber(r[i]), 0) === toNumber(r[total]));
  return new Map(report.data.map((r) => [r[0].trim(), Math.round((toNumber(r[foreign]) + toNumber(r[trust])) / 1000)]));
}

/** 融資融券彙總 → 代號 → 融資使用率（餘額 ÷ 限額，千分比） */
export function parseMargin(report) {
  const table = report.tables?.find((t) => t.data?.length > MIN_ROWS);
  // 欄位：代號、名稱、融資（買進、賣出、現償、前日餘額、今日餘額、限額）、融券…
  if (!/今日餘額/.test(table?.fields?.[6]) || !/限額/.test(table?.fields?.[7])) throw new Error('融資彙總格式不對');
  checkRows(table.data, (r) => toNumber(r[5]) + toNumber(r[2]) - toNumber(r[3]) - toNumber(r[4]) === toNumber(r[6]));
  return usage(table.data, 6, 7);
}

/** 週報的標題寫「某日至某日」，確認拿到的是要的那一週 */
function checkWeek(report, date) {
  const [, y, m, d] = /至(\d+)年(\d+)月(\d+)日/.exec(report.title ?? '') ?? [];
  if (!d || weekNumber(`${Number(y) + 1911}/${m}/${d}`) !== weekNumber(date)) throw new Error(`法人週報不是 ${date} 那一週`);
}

/** 週報只能用那週第一個交易日查；怕有例外，查不到就換下一天。整週都沒有就回傳 null */
async function fetchFlow(days, fetchReport) {
  for (const day of days) {
    const report = await fetchReport('fund/TWT54U?selectType=ALLBUT0999', day);
    if (hasNoData(report)) continue;
    checkWeek(report, day);
    return parseFlow(report);
  }
  return null;
}

/** 融資是餘額，用那週最後一個交易日的；Yahoo 偶爾會把假日也列進來，查不到就往前一天 */
async function fetchMargin(days, fetchReport) {
  for (const day of days.toReversed()) {
    const report = await fetchReport('marginTrading/MI_MARGN?selectType=ALL', day);
    if (hasNoData(report)) continue;
    checkReportDate(report, day);
    return parseMargin(report);
  }
  return null;
}

// ---- 上櫃：櫃買中心 ----

/** 法人週報 → 代號 → 外資＋投信買賣超張數；欄位名稱都一樣（買進、賣出、買賣超），所以用加總關係確認位置沒有變 */
export function parseOtcFlow(report) {
  const rows = report.tables?.[0]?.data ?? [];
  const [FOREIGN, FOREIGN_DEALER, FOREIGN_ALL, TRUST, DEALER, TOTAL] = [4, 7, 10, 13, 22, 23]; // 都是買賣超股數
  if (rows.length <= MIN_ROWS) throw new Error('上櫃法人週報格式不對');
  checkRows(rows, (r) => {
    const at = (i) => toNumber(r[i]);
    return at(FOREIGN) + at(FOREIGN_DEALER) === at(FOREIGN_ALL) && at(FOREIGN_ALL) + at(TRUST) + at(DEALER) === at(TOTAL);
  });
  return new Map(rows.map((r) => [r[0].trim(), Math.round((toNumber(r[FOREIGN]) + toNumber(r[TRUST])) / 1000)]));
}

/** 融資餘額 → 代號 → 融資使用率（千分比） */
export function parseOtcMargin(report) {
  const { fields = [], data = [] } = report.tables?.[0] ?? {};
  const names = [/^前資餘額/, /^資買/, /^資賣/, /^現償/, /^資餘額/, /^資限額/]; // 只比開頭；有的欄名後面會寫單位「(張)」
  const [before, bought, sold, repaid, balance, limit] = names.map((pattern) => fields.findIndex((f) => pattern.test(f)));
  if ([before, bought, sold, repaid, balance, limit].includes(-1) || data.length <= MIN_ROWS) throw new Error('上櫃融資餘額格式不對');
  checkRows(data, (r) => toNumber(r[before]) + toNumber(r[bought]) - toNumber(r[sold]) - toNumber(r[repaid]) === toNumber(r[balance]));
  return usage(data, balance, limit);
}

/** 用那週任何一天都查得到整週；整週都沒開盤時會給前一週的，看副標題的「某日 ~ 某日」就知道 */
async function fetchOtcFlow(days, fetchReport) {
  const report = await fetchReport('insti/dailyTrade?type=Weekly&sect=EW', days.at(-1));
  const [, y, m, d] = /~\s*(\d+)年(\d+)月(\d+)日/.exec(report.tables?.[0]?.subtitle ?? '') ?? [];
  if (!d) throw new Error('上櫃法人週報沒有寫日期');
  return weekNumber(`${Number(y) + 1911}/${m}/${d}`) === weekNumber(days[0]) ? parseOtcFlow(report) : null;
}

/** 沒有資料的日子會給空的表格，一樣往前一天找 */
async function fetchOtcMargin(days, fetchReport) {
  for (const day of days.toReversed()) {
    const report = await fetchReport('margin/balance?', day);
    if (report.tables?.[0]?.data?.length === 0) continue;
    checkReportDate(report, day);
    return parseOtcMargin(report);
  }
  return null;
}

// ---- 每週更新 ----

/** 忙的時候會給錯的報表（別天的、數字跑到隔壁欄），再抓一次多半就正常；第二次要真的重抓，不能用存下來的 */
const twice = (job) => job(false).catch(() => job(true));

/** gap 是每次請求後停多久（毫秒）；證交所限制 5 秒 3 次，抓慢一點才不會被擋 */
const SOURCES = {
  TWSE: {
    gap: 2500,
    urlOf: (path, day) => `https://www.twse.com.tw/rwd/zh/${path}&date=${day.replaceAll('/', '')}&response=json`,
    fetchFlow,
    fetchMargin,
  },
  TPEX: {
    gap: 1000,
    urlOf: (path, day) => `https://www.tpex.org.tw/www/zh-tw/${path}&date=${day}&response=json`,
    fetchFlow: fetchOtcFlow,
    fetchMargin: fetchOtcMargin,
  },
};

/**
 * 補上缺的每一週；中途失敗就停在那裡，已經補好的照用，下次部署再接著補
 * @param codes 要記錄的股票；新上市的股票前面補 null
 * @param getJson 抓 JSON 的函式；第二個參數是 true 時要重抓，不能用存下來的
 * @param market TWSE 上市、TPEX 上櫃
 */
export async function updateChips(chips, { codes, tradingDates, today, getJson, market = 'TWSE', gap = SOURCES[market].gap }) {
  const source = SOURCES[market];
  const fetchReport = (isFresh) => async (path, day, isRetry = false) => {
    const report = await getJson(source.urlOf(path, day), isFresh || isRetry);
    await new Promise((r) => setTimeout(r, gap));
    // 查太快時，證交所會回假的「沒有符合條件的資料」，再問一次還是沒有才算數
    return hasNoData(report) && !isRetry ? fetchReport(isFresh)(path, day, true) : report;
  };
  const result = { weeks: [...chips.weeks], flow: {}, margin: {} };
  for (const code of new Set([...Object.keys(chips.flow), ...codes])) {
    for (const key of ['flow', 'margin']) result[key][code] = [...(chips[key][code] ?? new Array(chips.weeks.length).fill(null))];
  }
  const missing = missingWeeks(chips, tradingDates, today);
  for (const days of missing) {
    try {
      const flow = await twice((isFresh) => source.fetchFlow(days, fetchReport(isFresh)));
      const margin = await twice((isFresh) => source.fetchMargin(days, fetchReport(isFresh)));
      // 最新一週還沒公布就等下次；更早的週一直沒資料就記成 null，才不會卡住後面的
      if ((!flow || !margin) && days === missing.at(-1)) throw new Error('還沒有資料');
      result.weeks.push(days.at(-1));
      for (const code of Object.keys(result.flow)) {
        result.flow[code].push(flow ? (flow.get(code) ?? 0) : null);
        result.margin[code].push(margin?.get(code) ?? null);
      }
    } catch (e) {
      console.warn(`::warning::${days.at(-1)} 那週的籌碼資料抓不到，先用舊的：${e.message}`);
      break;
    }
  }
  return result;
}

/** 模擬從某一天開始，只留下算得到那天的週數；再往前的刪掉，檔案才不會越來越大 */
export function keepWeeksFor(chips, startDate) {
  const first = weekNumber(startDate) - RULES.flowWeeks - MAX_MISSING_WEEKS;
  const from = Math.max(0, chips.weeks.findIndex((week) => weekNumber(week) >= first));
  const cut = (all) => Object.fromEntries(Object.entries(all).map(([code, list]) => [code, list.slice(from)]));
  return { weeks: chips.weeks.slice(from), flow: cut(chips.flow), margin: cut(chips.margin) };
}
