// 拿法人專案存的原始資料和官方報表逐檔比對，確認存的不是舊版或別天的（check-live.mjs 每天早上用）
import { checkReportDate } from './official-quotes.mjs';

const SAVED = 'https://raw.githubusercontent.com/Mickey11566/tw-institutional-stocker/main/data/recent/';
const TWSE = 'https://www.twse.com.tw/rwd/zh/fund/';
const TPEX = 'https://www.tpex.org.tw/www/zh-tw/insti/';
const MAX_DIFFERENT = 0.01; // 超過 1% 的股票不同才算有問題
const MIN_STOCKS = 500; // 正常上市約 1300 檔、上櫃約 900 檔
const TRIES = 3; // 官方有時會給舊版，不一樣就隔一下再比
const WAIT_MS = 30_000;

const number = (text) => Number(String(text).replaceAll(',', ''));
const compact = (date) => date.replaceAll('-', '');
const slash = (date) => date.replaceAll('-', '/');
const netOf = (row) => number(row.at(-4)) + number(row.at(-3)) + number(row.at(-2)); // 外資＋投信＋自營商
const sharesOf = (row) => number(row.at(-2));

/** 存檔名稱、存檔那一列要比的數字、官方網址、官方要比的欄位 */
const REPORTS = {
  上市買賣超: { file: 'twse_flows.csv', saved: netOf, column: '三大法人買賣超股數', url: (date) => `${TWSE}T86?date=${compact(date)}&selectType=ALLBUT0999&response=json` },
  上櫃買賣超: { file: 'tpex_flows.csv', saved: netOf, column: '三大法人買賣超股數', url: (date) => `${TPEX}dailyTrade?type=Daily&sect=EW&date=${slash(date)}&response=json` },
  上市外資持股: { file: 'twse_foreign.csv', saved: sharesOf, column: '持有股數', url: (date) => `${TWSE}MI_QFIIS?date=${compact(date)}&selectType=ALLBUT0999&response=json` },
  上櫃外資持股: { file: 'tpex_foreign.csv', saved: sharesOf, column: '持有股數', url: (date) => `${TPEX}qfii?date=${slash(date)}&response=json` },
};

/** 存檔裡某一天的數字：代號 → 數字 */
export function savedValues(csv, date, valueOf) {
  const rows = csv.split(/\r?\n/).map((line) => line.split(','));
  return new Map(rows.filter((row) => row[0] === date).map((row) => [row[1], valueOf(row)]));
}

/** 官方報表的數字：代號 → 數字 */
export function officialValues(report, date, column) {
  checkReportDate(report, slash(date));
  const { fields = [], data = [] } = report.tables?.[0] ?? report;
  const [code, value] = ['代號', column].map((name) => fields.findIndex((field) => field.includes(name)));
  if (code < 0 || value < 0) throw new Error(`沒有「${column}」這一欄`);
  return new Map(data.map((row) => [String(row[code]).trim(), number(row[value])]));
}

/** 逐檔比對，回傳問題說明；沒問題是 null */
export function compare(saved, official) {
  const both = [...saved.keys()].filter((code) => official.has(code));
  if (both.length < MIN_STOCKS) return `只有 ${both.length} 檔能比對，不完整`;
  const different = both.filter((code) => saved.get(code) !== official.get(code));
  return different.length > both.length * MAX_DIFFERENT ? `有 ${different.length} 檔和官方不同，例如 ${different.slice(0, 3).join('、')}` : null;
}

/**
 * 四份報表都比一次，回傳有問題的
 * 官方連不上時只提醒、不算問題，因為不是資料錯
 */
export async function findDifferences(date, { getText, getJson, waitMs = WAIT_MS }) {
  const problems = [];
  for (const [name, { file, saved, column, url }] of Object.entries(REPORTS)) {
    const mine = savedValues(await getText(SAVED + file), date, saved);
    let problem = null;
    for (let i = 0; i < TRIES; i++) {
      if (i) await new Promise((r) => setTimeout(r, waitMs));
      try {
        problem = compare(mine, officialValues(await getJson(url(date)), date, column));
        if (!problem) break;
      } catch (e) {
        console.warn(`::warning::${name}的官方報表讀不到：${e.message}`);
      }
    }
    if (problem) problems.push(`${date} 的${name}${problem}`);
  }
  return problems;
}
