// 操作單和持股健檢用的每月營收：每檔每月一筆，每次部署重抓最新的一個月
// 每一天看到的營收成長在 src/app/@service/revenue-history.ts，持股健檢也用同一份
import { latestMonth, PUBLISH_DAY, shiftMonth } from '../src/app/@service/revenue-history.ts';

export { dailyRevenueGrowth, latestMonth, shiftMonth } from '../src/app/@service/revenue-history.ts';

/** csv 是公開資訊觀測站，公司一申報就更新；json 是備援的開放資料，每月 17 日左右才更新 */
const SOURCES = {
  TWSE: { csv: 'https://mopsov.twse.com.tw/nas/t21/sii/t21sc03_', json: 'https://openapi.twse.com.tw/v1/opendata/t187ap05_L' }, // 上市
  TPEX: { csv: 'https://mopsov.twse.com.tw/nas/t21/otc/t21sc03_', json: 'https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O' }, // 上櫃
};
const publishDate = (month) => `${shiftMonth(month, 1)}/${PUBLISH_DAY}`;
const MIN_COMPANIES = 500; // 少於這個數字代表檔案不完整
const RESTATED = 0.005; // 去年同月和我們存的差這麼多以上，才算重編過

/**
 * 格式：{ months: ['2026/11'], revenue: { 代號: [千元] }, since: { '2026/11': '2026/12/15' } }，月份由舊到新；null 代表沒資料
 * since 只記「11 日過後才拿到」的月份是哪天拿到的：模擬要照當時看得到的資料算，事後補到的不能改變過去的買賣
 * base 只記公司重編過的去年同月：{ 代號: { '2026/11': 千元 } }
 */
export const isRevenue = (data) => Array.isArray(data?.months) && data.months.length > 0 && typeof data.revenue === 'object';

/** 兩份歷史檔挑比較新的；格式不對的不用 */
export const newerRevenue = (a, b) => {
  if (!isRevenue(a) || !isRevenue(b)) return isRevenue(a) ? a : isRevenue(b) ? b : null;
  return a.months.at(-1) >= b.months.at(-1) ? a : b;
};

/** 內建的重編紀錄，接上線上那份 */
export const mergeBase = (seed, live) => {
  const codes = new Set([...Object.keys(seed?.base ?? {}), ...Object.keys(live?.base ?? {})]);
  return Object.fromEntries([...codes].map((code) => [code, { ...seed?.base?.[code], ...live?.base?.[code] }]));
};

/** 一列資料 → [代號, { now 當月, before 公司寫的去年當月 }]，單位千元；確認是要的那個月 */
function toEntry(row, month) {
  // 觀測站寫 115/8，開放資料寫 11508
  const [, year, number] = /^(\d{3})\/?(\d{1,2})$/.exec(row['資料年月']) ?? [];
  if (`${Number(year) + 1911}/${String(number).padStart(2, '0')}` !== month) throw new Error(`營收不是 ${month} 的`);
  return [row['公司代號'].trim(), { now: Number(row['營業收入-當月營收']), before: Number(row['營業收入-去年當月營收']) }];
}

function toMap(rows, month) {
  if (rows.length < MIN_COMPANIES) throw new Error(`${month} 營收只有 ${rows.length} 家，不完整`);
  return new Map(rows.map((row) => toEntry(row, month)).filter(([, { now }]) => Number.isFinite(now)));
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
async function fetchMonth(month, { getText, getJson, market }) {
  const [year, number] = month.split('/').map(Number);
  try {
    return parseCsv(await getText(`${SOURCES[market].csv}${year - 1911}_${number}.csv`), month);
  } catch (e) {
    console.warn(`觀測站的 ${month} 營收抓不到，改用開放資料：${e.message}`);
    return toMap(await getJson(SOURCES[market].json), month);
  }
}

/**
 * 補上缺的月份，並重抓最新一個月（有些公司會晚交或更正）；抓不到就先用舊的
 * @param codes 要記錄的股票；新上市的股票前面補 null
 * @param market TWSE 上市、TPEX 上櫃
 */
export async function updateRevenue(store, { codes, today, getText, getJson, market = 'TWSE' }) {
  const months = [...store.months];
  const since = { ...store.since };
  const base = structuredClone(store.base ?? {});
  const revenue = Object.fromEntries(
    [...new Set([...Object.keys(store.revenue), ...codes])].map((code) => [code, [...(store.revenue[code] ?? new Array(months.length).fill(null))]]),
  );
  const latest = latestMonth(today);
  try {
    let month = months.at(-1) < latest ? shiftMonth(months.at(-1), 1) : latest;
    for (; month <= latest; month = shiftMonth(month, 1)) {
      const values = await fetchMonth(month, { getText, getJson, market });
      if (month > months.at(-1)) {
        months.push(month);
        if (today > publishDate(month)) since[month] = today;
      }
      const at = months.indexOf(month);
      const yearAgo = months.indexOf(shiftMonth(month, -12));
      for (const [code, list] of Object.entries(revenue)) {
        const value = values.get(code);
        list[at] = value?.now ?? list[at] ?? null;
        if (!value) continue;
        const isRestated = value.before > 0 && list[yearAgo] > 0 && Math.abs(value.before / list[yearAgo] - 1) > RESTATED;
        if (isRestated) base[code] = { ...base[code], [month]: value.before };
        else delete base[code]?.[month];
      }
    }
  } catch (e) {
    console.warn(`::warning::${latest} 的營收抓不到，先用舊的：${e.message}`);
  }
  return { months, revenue, since, base };
}
