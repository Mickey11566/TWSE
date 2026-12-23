// 操作單用的每月營收：每檔每月一筆，每次部署重抓最新的一個月
// 規則的數字在 src/app/@service/plan-rules.ts
import { PLAN_RULES } from '../src/app/@service/plan-rules.ts';

const MOPS = 'https://mopsov.twse.com.tw/nas/t21/sii/t21sc03_'; // 公開資訊觀測站，公司一申報就更新
const OPEN_DATA = 'https://openapi.twse.com.tw/v1/opendata/t187ap05_L'; // 備援；每月 17 日左右才更新
const PUBLISH_DAY = 11; // 每個月 10 日前要公布上個月的營收，所以 11 日起才當作知道
const publishDate = (month) => `${shiftMonth(month, 1)}/${PUBLISH_DAY}`;
const MIN_COMPANIES = 500; // 少於這個數字代表檔案不完整

/** YYYY/MM 往前或往後幾個月 */
export function shiftMonth(month, count) {
  const [year, number] = month.split('/').map(Number);
  const total = year * 12 + number - 1 + count;
  return `${Math.floor(total / 12)}/${String((total % 12) + 1).padStart(2, '0')}`;
}

/** YYYY/MM/DD → 那天已經公布的最新月份 */
export function latestMonth(date) {
  return shiftMonth(date.slice(0, 7), Number(date.slice(8)) >= PUBLISH_DAY ? -1 : -2);
}

/**
 * 格式：{ months: ['2026/11'], revenue: { 代號: [千元] }, since: { '2026/11': '2026/12/15' } }，月份由舊到新；null 代表沒資料
 * since 只記「11 日過後才拿到」的月份是哪天拿到的：模擬要照當時看得到的資料算，事後補到的不能改變過去的買賣
 */
export const isRevenue = (data) => Array.isArray(data?.months) && data.months.length > 0 && typeof data.revenue === 'object';

/** 兩份歷史檔挑比較新的；格式不對的不用 */
export const newerRevenue = (a, b) => {
  if (!isRevenue(a) || !isRevenue(b)) return isRevenue(a) ? a : isRevenue(b) ? b : null;
  return a.months.at(-1) >= b.months.at(-1) ? a : b;
};

/** 一列資料 → [代號, 千元]；確認是要的那個月 */
function toEntry(row, month) {
  const [year, number] = shiftMonth(month, 0).split('/').map(Number);
  const expected = `${year - 1911}${String(number).padStart(2, '0')}`;
  if (String(row['資料年月']).replace('/', '') !== expected) throw new Error(`營收不是 ${month} 的`);
  return [row['公司代號'].trim(), Number(row['營業收入-當月營收'])];
}

function toMap(rows, month) {
  if (rows.length < MIN_COMPANIES) throw new Error(`${month} 營收只有 ${rows.length} 家，不完整`);
  return new Map(rows.map((row) => toEntry(row, month)).filter(([, value]) => Number.isFinite(value)));
}

/** 觀測站的 CSV；每個欄位都有引號，備註可能有逗號，但在最後一欄，不影響前面 */
export function parseCsv(text, month) {
  const [header, ...lines] = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  const names = header.split(',');
  const rows = lines.map((line) => {
    const cells = line.replace(/^"/, '').split('","');
    return Object.fromEntries(names.map((name, i) => [name, cells[i] ?? '']));
  });
  return toMap(rows, month);
}

/** 某個月全部公司的營收；觀測站抓不到就用開放資料（只有最新一個月） */
async function fetchMonth(month, { getText, getJson }) {
  const [year, number] = month.split('/').map(Number);
  try {
    return parseCsv(await getText(`${MOPS}${year - 1911}_${number}.csv`), month);
  } catch (e) {
    console.warn(`觀測站的 ${month} 營收抓不到，改用開放資料：${e.message}`);
    return toMap(await getJson(OPEN_DATA), month);
  }
}

/**
 * 補上缺的月份，並重抓最新一個月（有些公司會晚交或更正）；抓不到就先用舊的
 * @param codes 要記錄的股票；新上市的股票前面補 null
 */
export async function updateRevenue(store, { codes, today, getText, getJson }) {
  const months = [...store.months];
  const since = { ...store.since };
  const revenue = Object.fromEntries(
    [...new Set([...Object.keys(store.revenue), ...codes])].map((code) => [code, [...(store.revenue[code] ?? new Array(months.length).fill(null))]]),
  );
  const latest = latestMonth(today);
  try {
    let month = months.at(-1) < latest ? shiftMonth(months.at(-1), 1) : latest;
    for (; month <= latest; month = shiftMonth(month, 1)) {
      const values = await fetchMonth(month, { getText, getJson });
      if (month > months.at(-1)) {
        months.push(month);
        if (today > publishDate(month)) since[month] = today;
      }
      const at = months.indexOf(month);
      for (const [code, list] of Object.entries(revenue)) list[at] = values.get(code) ?? list[at] ?? null;
    }
  } catch (e) {
    console.warn(`::warning::${latest} 的營收抓不到，先用舊的：${e.message}`);
  }
  return { months, revenue, since };
}

/**
 * 一檔股票每一天看到的「近 3 個月營收比去年同期多幾 %」；資料不夠是 null
 * 最新一個月還沒抓到時，先用手上最新的
 */
export function dailyRevenueGrowth(store, code, dates) {
  const list = store?.revenue[code];
  if (!list) return dates.map(() => null);
  const indexOf = new Map(store.months.map((month, i) => [month, i]));
  const total = (month) => {
    const values = Array.from({ length: PLAN_RULES.warning.revenueMonths }, (_, back) => list[indexOf.get(shiftMonth(month, -back))] ?? null);
    return values.includes(null) ? null : values.reduce((sum, v) => sum + v, 0);
  };
  const growth = (month) => {
    const [now, before] = [total(month), total(shiftMonth(month, -12))];
    return now === null || !(before > 0) ? null : (now / before - 1) * 100;
  };
  const cache = new Map();
  return dates.map((date) => {
    let month = [latestMonth(date), store.months.at(-1)].sort()[0];
    while (store.since?.[month] > date) month = shiftMonth(month, -1);
    if (!cache.has(month)) cache.set(month, growth(month));
    return cache.get(month);
  });
}
