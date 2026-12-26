// 官方公布的除權息、減資、變更面額參考價：每次部署補上新的，存在 public/data/actions.json；以前的在 actions-seed.json
// 用來核對 Yahoo 的還原股價，做法在 src/app/@service/corporate-actions.ts
import { isCommonStock } from '../src/app/@service/triple-signal.ts';
import { checkReportDate, checkRows } from './official-quotes.mjs';

const MARKET = '0050'; // 大盤用它判斷，所以也要收錄
const MIN_OTC = 500; // 上櫃大約 900 檔個股，太少就是資料不對
const WAIT_MS = 2000; // 證交所 5 秒最多 3 次
const RECHECK_DAYS = 10; // 傍晚抓的時候名單可能還沒列完，所以最近幾天的每次都重看一次
const RECHECK_SHARE_DAYS = 60; // 除權、減資後可能好幾週沒有人成交（5205 在 2021 年隔了 14 天），所以看久一點
const MAX_DELAY = 10; // 颱風假那天的除權息，最多順延幾天（後面可能接著連假）；更久就是交易日清單缺了一段
const DAY = 86_400_000;

const twse = (path) => (from, to) => `https://www.twse.com.tw/rwd/zh/${path}?startDate=${from.replaceAll('/', '')}&endDate=${to.replaceAll('/', '')}&response=json`;
const tpex = (path) => (from, to) => `https://www.tpex.org.tw/www/zh-tw/bulletin/${path}?startDate=${from}&endDate=${to}&response=json`;
/**
 * 每個市場三份報表，key 是股數有變的存到哪裡。days：往回查幾天，要長到一定有資料，
 * 因為證交所忙的時候會回「沒有符合條件的資料」，分不出真假
 */
const REPORTS = {
  TWSE: [
    { name: '除權息', key: 'rights', url: twse('exRight/TWT49U'), days: 45 },
    { name: '減資', key: 'resized', url: twse('reducation/TWTAUU'), days: 365 },
    { name: '變更面額', key: 'resized', url: twse('change/TWTB8U'), days: 365 * 3 },
  ],
  TPEX: [
    { name: '除權息', key: 'rights', url: tpex('exDailyQ'), days: 45 },
    { name: '減資', key: 'resized', url: tpex('revivt'), days: 365 },
    { name: '變更面額', key: 'resized', url: tpex('pvChgRslt'), days: 365 * 3 },
  ],
};
/** 同一種欄位，每份報表的名稱不一樣 */
const FIELDS = {
  date: ['資料日期', '除權息日期', '恢復買賣日期'],
  code: ['股票代號', '證券代號', '代號'],
  previous: ['除權息前收盤價', '停止買賣前收盤價格', '最後交易日之收盤價格'],
  reference: ['除權息參考價', '恢復買賣參考價', '減資恢復買賣開始日參考價格', '恢復買賣開始參考價'],
  highest: ['漲停價格', '漲停價'],
  lowest: ['跌停價格', '跌停價'],
};
/** 每一次除權的明細：配多少現金、多少股；總表只有合計，分不出來 */
const DETAIL = (code, date) => `https://www.twse.com.tw/rwd/zh/exRight/TWT49UDetail?STK_NO=${code}&T1=${date.replaceAll('/', '')}&response=json`;
const DETAIL_CASH = '(每股配發現金股利)除息';
const KIND = '權/息';
const AFTER_DIVIDEND = '減除股利參考價';
const CASH = '息值'; // 只有櫃買中心的除權息表有
const [CUT_REASON, CUT_DETAIL] = ['減資原因', '詳細資料']; // 減資的明細：上市寫「代號, 日期」要另外查，上櫃直接附上內容
const CUT = (code, day) => `https://www.twse.com.tw/rwd/zh/reducation/TWTAVUDetail?STK_NO=${code}&FILE_DATE=${day}&response=json`;
const [CUT_SHARES, CUT_REFUND] = ['每壹仟股換發新股票', '每股退還股款'];

/** 還沒到的除權息 */
const FORECASTS = [
  { url: 'https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL', date: 'Date', code: 'Code' },
  { url: 'https://www.tpex.org.tw/openapi/v1/tpex_exright_prepost', date: 'ExRrightsExDividendDate', code: 'SecuritiesCompanyCode' },
];

const number = (text) => Number(String(text).replaceAll(',', ''));
/** 某一天的前幾天 */
const daysBefore = (date, days) => new Date(Date.parse(date.replaceAll('/', '-')) - days * DAY).toISOString().slice(0, 10).replaceAll('-', '/');
const isKept = (code) => isCommonStock(code) || code === MARKET;
const round = (value) => Number(value.toFixed(6));

/** 115年12月23日、115/12/23、1151223 → 2026/12/23 */
function toDate(text) {
  const [, year, month, day] = /^\s*(\d{3})\D?(\d{2})\D?(\d{2})/.exec(text) ?? [];
  if (!day) throw new Error(`看不懂日期 ${text}`);
  return `${Number(year) + 1911}/${month}/${day}`;
}

/** 一份報表 → [{ date, code, previous, reference, afterDividend, cash, detail, isCash }]；格式不對或數字對不起來就丟出錯誤 */
export function parseActions(json) {
  const { fields, data } = json?.tables?.[0] ?? json ?? {};
  if (!data?.length) throw new Error(`沒有資料（${json?.stat}）`);
  const [date, code, previous, reference, highest, lowest] = Object.entries(FIELDS).map(([key, names]) => {
    const at = fields.findIndex((f) => names.includes(f));
    if (at < 0) throw new Error(`找不到欄位 ${key}`);
    return at;
  });
  const [kind, afterDividend, cash, detail] = [KIND, AFTER_DIVIDEND, CASH, CUT_DETAIL].map((f) => fields.indexOf(f));
  // 證交所忙的時候，數字會跑到隔壁欄：參考價一定在漲跌停之間（不含現金增資的那個參考價才是漲跌停的基準）
  checkRows(data, (row) => {
    const base = afterDividend < 0 ? number(row[reference]) : number(row[afterDividend]);
    return number(row[previous]) > 0 && number(row[reference]) > 0 && number(row[lowest]) <= base && base <= number(row[highest]);
  });
  return data.map((row) => ({
    date: toDate(row[date]),
    code: row[code].trim(),
    previous: number(row[previous]),
    reference: number(row[reference]),
    afterDividend: afterDividend < 0 ? number(row[reference]) : number(row[afterDividend]),
    ...(cash >= 0 && { cash: number(row[cash]) }),
    ...(fields.includes(CUT_REASON) && { detail: row[detail] }),
    isCash: kind >= 0 && /^除?息$/.test(row[kind].trim()),
  }));
}

/** 上市的某一次除權，每股配多少現金（元）；沒有配是 0。查不到就回傳 undefined，之後照 Yahoo 扣的算（會差 1% 以內） */
export async function loadCash(code, date, getJson) {
  try {
    const { fields, data } = await getJson(DETAIL(code, date));
    const [row] = data;
    if (row[0].trim() !== code) throw new Error(`拿到的是 ${row[0]} 的`);
    const cash = Number(/^[\d.]*/.exec(row[fields.indexOf(DETAIL_CASH)].trim())[0]); // 「3 元／股」；沒有配現金是空的
    if (!Number.isFinite(cash)) throw new Error(`看不懂 ${row}`);
    return cash;
  } catch (e) {
    console.warn(`${code} ${date} 的除權明細抓不到，先照 Yahoo 扣的算：${e.message}`);
    return undefined;
  }
}

/** 減資的明細：[原本 1 股換成幾股, 每股退還多少元]。查不到就回傳 undefined：先照參考價算股數，下次再查 */
export async function loadExchange(code, detail, getJson) {
  try {
    let values;
    if (detail.includes('<')) {
      values = [CUT_SHARES, CUT_REFUND].map((name) => new RegExp(`${name}:</th><td>([\\d.,]+)`).exec(detail)[1]);
    } else {
      const [stock, day] = detail.split(',').map((part) => part.trim());
      const { fields, data } = await getJson(CUT(stock, day));
      if (stock !== code || data[0][0].trim() !== code) throw new Error(`拿到的是 ${data[0][0]} 的`);
      values = [CUT_SHARES, CUT_REFUND].map((name) => /^[\d.,]+/.exec(data[0][fields.findIndex((f) => f.startsWith(name))].trim())[0]);
    }
    const [shares, refund] = values.map(number);
    if (!(shares > 0 && shares <= 1000 && refund >= 0)) throw new Error(`看不懂 ${values}`);
    return [round(shares / 1000), refund];
  } catch (e) {
    console.warn(`${code} 的減資明細抓不到，先照參考價算股數：${e.message}`);
    return undefined;
  }
}

/** 抓一份報表；連不上、假的「沒有資料」、數字對不起來時，隔一下再試，最多 3 次 */
async function loadReport({ name, url }, getJson, waitMs) {
  for (let tries = 1; ; tries++) {
    try {
      return parseActions(await getJson(url));
    } catch (e) {
      if (tries === 3) throw new Error(`${name}抓不到：${e.message}`);
      await new Promise((r) => setTimeout(r, waitMs * tries * 2));
    }
  }
}

/** 內建的，加上線上後來補的；同一天同一檔以內建的為準，修正過內建檔才會生效 */
export function mergeActions(seed, live) {
  if (!(live?.through?.TWSE >= seed.through.TWSE)) return seed;
  const merge = (key) => {
    const dates = [...new Set([...Object.keys(seed[key]), ...Object.keys(live[key])])];
    return Object.fromEntries(dates.map((date) => [date, { ...live[key][date], ...seed[key][date] }]));
  };
  return { ...live, cash: merge('cash'), rights: merge('rights'), resized: merge('resized') };
}

/**
 * 把上次之後到 to 這天的加進去（不修改傳進來的）
 * @param market TWSE 或 TPEX
 * @param tradingDays 官方的交易日，中間不能有缺；颱風假那天的除權息，順延到下一個交易日
 * @param closesOf 日期 → 那天的官方收盤價（代號 → 收盤價）；股數有變的才需要
 */
export async function updateActions(saved, market, to, options) {
  const through = saved.through[market];
  if (through > to) return saved;
  try {
    return await addActions(saved, market, to, options);
  } catch (e) {
    if (through < to) throw e;
    console.warn(`::warning::${market} 的除權息沒辦法再核對一次，用已經收錄的：${e.message}`);
    return saved;
  }
}

async function addActions(saved, market, to, { getJson, tradingDays, closesOf, waitMs = WAIT_MS }) {
  const since = daysBefore(saved.through[market], RECHECK_DAYS);
  const shareSince = daysBefore(saved.through[market], RECHECK_SHARE_DAYS);
  const next = { ...saved, through: { ...saved.through, [market]: to }, cash: { ...saved.cash }, rights: { ...saved.rights }, resized: { ...saved.resized } };
  const add = (key, { date, code }, value) => (next[key][date] = { ...next[key][date], [code]: value });
  const openDays = [...new Set([...tradingDays, to])].sort();
  const openDay = (date) => {
    const day = date < openDays[0] ? date : (openDays.find((d) => d >= date) ?? date);
    if (daysBefore(day, MAX_DELAY) > date) throw new Error(`交易日清單沒有 ${date} 到 ${day} 之間的日子`);
    return day;
  };
  /** 恢復交易那天剛好沒有人成交的，記在之後第一個有成交的日子；都還沒有就是 null，下次再看 */
  const firstTrade = async ({ date, code }) => {
    for (const day of openDays.filter((d) => d >= date && d > since && d <= to)) { // 更早的以前看過了
      const close = (await closesOf(day)).get(code);
      if (close > 0) return { date: day, code, close };
    }
    return null;
  };
  for (const { name, key, url, days } of REPORTS[market]) {
    const from = [shareSince, daysBefore(to, days)].sort()[0];
    const list = await loadReport({ name, url: url(from, to) }, getJson, waitMs);
    const recent = list.filter((a) => a.date > daysBefore(shareSince, MAX_DELAY) && a.date <= to && isKept(a.code)).map((a) => ({ ...a, listedDate: a.date, date: openDay(a.date) }));
    for (const action of recent.filter((a) => a.date > (a.isCash ? since : shareSince) && a.date <= to)) {
      const { previous, reference, afterDividend } = action;
      if (action.isCash) {
        add('cash', action, round(reference / previous));
        continue;
      }
      const savedOn = Object.keys(next[key]).find((date) => date >= action.date && next[key][date][action.code]?.[0] === previous && next[key][date][action.code][2] === reference);
      if (action.detail) {
        const old = next[key][savedOn]?.[action.code];
        const trade = old ? { date: savedOn, code: action.code, close: old[1] } : await firstTrade(action);
        if (!trade || old?.[5]) continue;
        await new Promise((r) => setTimeout(r, waitMs));
        const exchange = await loadExchange(action.code, action.detail, getJson);
        add(key, trade, [previous, trade.close, reference, ...(exchange ? [null, null, exchange] : [])]);
        continue;
      }
      const trade = savedOn ? null : await firstTrade(action);
      if (!trade) continue;
      const isListedRights = market === 'TWSE' && key === 'rights';
      if (isListedRights) await new Promise((r) => setTimeout(r, waitMs));
      const cash = isListedRights ? await loadCash(action.code, action.listedDate, getJson) : action.cash;
      const extra = [afterDividend > reference ? afterDividend : null, cash];
      add(key, trade, [previous, trade.close, reference, ...(cash === undefined ? extra.slice(0, extra[0] === null ? 0 : 1) : extra)]);
    }
    await new Promise((r) => setTimeout(r, waitMs));
  }
  return next;
}

/** 每日行情標成除權息、官方結果表卻還沒列出來的個股：日期 → 代號；這幾檔先照 Yahoo 扣的股利算，不能當作沒有除息 */
export function pendingActions({ cash, rights, resized }, ...marked) {
  const isKnown = (date, code) => [cash, rights, resized].some((list) => list[date]?.[code]);
  const pending = {};
  for (const [date, codes] of marked.flatMap(Object.entries)) {
    const unknown = codes.filter((code) => isKept(code) && !isKnown(date, code));
    if (unknown.length) pending[date] = [...new Set([...(pending[date] ?? []), ...unknown])];
  }
  return pending;
}

/** 上櫃某一天的行情：代號 → { open, high, low, close, previousClose }；除權息那天的 previousClose 是 null，其他的不寫 */
export async function loadOtcBars(date, getJson) {
  const report = await getJson(`https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes?date=${date}&response=json`);
  checkReportDate(report, date);
  const { fields = [], data = [] } = report.tables?.[0] ?? {};
  const [code, open, high, low, close] = ['代號', '開盤', '最高', '最低', '收盤'].map((name) => fields.findIndex((f) => f.startsWith(name)));
  if ([code, open, high, low, close].some((at) => at < 0) || data.length < MIN_OTC) throw new Error(`${date} 的上櫃行情只有 ${data.length} 檔`);
  const change = fields.findIndex((f) => f.startsWith('漲跌'));
  const isEx = (row) => /除/.test(row[change] ?? ''); // 那天的漲跌寫「除息」「除權」
  return new Map(data.map((row) => [row[code].trim(), { open: number(row[open]), high: number(row[high]), low: number(row[low]), close: number(row[close]), ...(isEx(row) && { previousClose: null }) }]));
}

/** 還沒到的除權息：日期 → 代號；兩個市場任何一個抓不到就只有另一個的 */
export async function loadUpcoming(after, getJson) {
  const upcoming = {};
  for (const { url, date, code } of FORECASTS) {
    const rows = await getJson(url).catch(() => []);
    for (const row of rows) {
      const day = toDate(row[date]);
      if (day > after && isKept(row[code])) (upcoming[day] ??= []).push(row[code]);
    }
  }
  return upcoming;
}
