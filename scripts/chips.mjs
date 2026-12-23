// 操作單用的籌碼資料：每檔每週一筆「法人買賣超張數」和「融資使用率」，每次部署只補抓新的一週
// 規則的數字在 src/app/@service/plan-rules.ts
import { PLAN_RULES, chipState } from '../src/app/@service/plan-rules.ts';

const RULES = PLAN_RULES.chip;
const TWSE = 'https://www.twse.com.tw/rwd/zh';
const REQUEST_GAP = 2500; // 證交所限制 5 秒 3 次，抓慢一點才不會被擋
const MARGIN_FALLBACK_WEEKS = 3; // 上週沒有融資資料時，最多往前找幾週
const MAX_MISSING_WEEKS = 3; // 13 週裡最多可以缺幾週，再多就不判斷

/** YYYY/MM/DD → 第幾週（週一開始），同一週的日期會得到同一個數字 */
export function weekNumber(date) {
  const [y, m, d] = date.split('/').map(Number);
  return Math.floor((Date.UTC(y, m - 1, d) / 86_400_000 + 3) / 7);
}

/** 格式：{ weeks: [每週最後一個交易日], flow: { 代號: [張] }, margin: { 代號: [千分比] } }；null 代表沒資料 */
export const isChips = (data) =>
  Array.isArray(data?.weeks) && data.weeks.length > 0 && typeof data.flow === 'object' && typeof data.margin === 'object';

/** 兩份歷史檔挑比較新的；格式不對的不用 */
export const newerChips = (a, b) => {
  if (!isChips(a) || !isChips(b)) return isChips(a) ? a : isChips(b) ? b : null;
  return a.weeks.at(-1) >= b.weeks.at(-1) ? a : b;
};

/** 已經結束、但歷史檔還沒有的每一週；一週是一個陣列，列出那週的交易日 */
export function missingWeeks(chips, tradingDates, today) {
  const last = weekNumber(chips.weeks.at(-1));
  const weeks = Map.groupBy(tradingDates, weekNumber);
  return [...weeks].filter(([week]) => week > last && week < weekNumber(today)).map(([, days]) => days);
}

const toNumber = (text) => Number(String(text).replaceAll(',', ''));

/** 證交所有正常回應，但那天沒有資料；和連線失敗要分開處理 */
const hasNoData = (report) => /沒有符合條件/.test(report?.stat ?? '');

/** 三大法人週報 → 代號 → 外資＋投信買賣超張數 */
export function parseFlow(report) {
  const at = (pattern) => (report.fields ?? []).findIndex((f) => pattern.test(f));
  const [foreign, trust] = [at(/^外.*買賣超股數/), at(/^投信買賣超股數/)];
  if (foreign < 0 || trust < 0 || !(report.data?.length > 500)) throw new Error('法人週報格式不對');
  return new Map(report.data.map((r) => [r[0].trim(), Math.round((toNumber(r[foreign]) + toNumber(r[trust])) / 1000)]));
}

/** 融資融券彙總 → 代號 → 融資使用率（餘額 ÷ 限額，千分比） */
export function parseMargin(report) {
  const table = report.tables?.find((t) => t.data?.length > 500);
  // 欄位：代號、名稱、融資（買進、賣出、現償、前日餘額、今日餘額、限額）、融券…
  if (!/今日餘額/.test(table?.fields?.[6]) || !/限額/.test(table?.fields?.[7])) throw new Error('融資彙總格式不對');
  return new Map(
    table.data.flatMap((r) => (toNumber(r[7]) > 0 ? [[r[0].trim(), Math.round((toNumber(r[6]) / toNumber(r[7])) * 1000)]] : [])),
  );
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

/** 融資是餘額，用那週最後一個交易日的 */
async function fetchMargin(days, fetchReport) {
  const report = await fetchReport('marginTrading/MI_MARGN?selectType=ALL', days.at(-1));
  return hasNoData(report) ? null : parseMargin(report);
}

/**
 * 補上缺的每一週；中途失敗就停在那裡，已經補好的照用，下次部署再接著補
 * @param codes 要記錄的股票；新上市的股票前面補 null
 * @param getJson 抓 JSON 的函式
 */
export async function updateChips(chips, { codes, tradingDates, today, getJson, gap = REQUEST_GAP }) {
  const fetchReport = async (path, day) => {
    const report = await getJson(`${TWSE}/${path}&date=${day.replaceAll('/', '')}&response=json`);
    await new Promise((r) => setTimeout(r, gap));
    return report;
  };
  const result = { weeks: [...chips.weeks], flow: {}, margin: {} };
  for (const code of new Set([...Object.keys(chips.flow), ...codes])) {
    for (const key of ['flow', 'margin']) result[key][code] = [...(chips[key][code] ?? new Array(chips.weeks.length).fill(null))];
  }
  const missing = missingWeeks(chips, tradingDates, today);
  for (const days of missing) {
    try {
      const flow = await fetchFlow(days, fetchReport);
      const margin = await fetchMargin(days, fetchReport);
      // 最新一週還沒公布就等下次；更早的週一直沒資料就記成 null，才不會卡住後面的
      if ((!flow || !margin) && days === missing.at(-1)) throw new Error('證交所還沒有資料');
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

const UNKNOWN = { state: chipState(null, null), flowPercent: null, marginPercent: null };

/**
 * 一檔股票每一天的籌碼狀態；整週都用上一週的資料，所以一週最多變一次
 * @returns 和 fullDates 一樣長的 [{ state, flowPercent, marginPercent }]
 */
export function dailyChips(chips, code, { fullDates, volumes }) {
  const flow = chips?.flow[code];
  const margin = chips?.margin[code];
  if (!flow || !margin) return fullDates.map(() => UNKNOWN);
  const indexOf = new Map(chips.weeks.map((date, i) => [weekNumber(date), i]));

  const flowPercent = (week, day) => {
    let lots = 0;
    let missing = 0;
    for (let back = 1; back <= RULES.flowWeeks; back++) {
      const value = flow[indexOf.get(week - back)] ?? null;
      if (value === null) missing++;
      else lots += value;
    }
    const volume = volumes.slice(day - RULES.volumeDays, day).reduce((sum, v) => sum + v, 0);
    return day < RULES.volumeDays || missing > MAX_MISSING_WEEKS || !volume ? null : ((lots * 1000) / volume) * 100;
  };
  const marginPercent = (week) => {
    for (let back = 1; back <= MARGIN_FALLBACK_WEEKS; back++) {
      const value = margin[indexOf.get(week - back)] ?? null;
      if (value !== null) return value / 10;
    }
    return null;
  };

  let current = UNKNOWN;
  let currentWeek = null;
  return fullDates.map((date, day) => {
    const week = weekNumber(date);
    if (week !== currentWeek) {
      currentWeek = week;
      const [f, m] = [flowPercent(week, day), marginPercent(week)];
      current = { state: chipState(f, m), flowPercent: f, marginPercent: m };
    }
    return current;
  });
}
