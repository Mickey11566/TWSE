// 證交所每天的行情：2026/12 起每天都存下來，股價以它為準，不靠 Yahoo；更早的只補 Yahoo 漏掉、寫錯的日子
// Yahoo 也會多出休市日（颱風假常見），找出來不算
import { taipeiDay as twDate } from '../src/app/@service/triple-signal.ts';

const MI_INDEX = 'https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX';
const FMTQIK = 'https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK';
const BFIAUU = 'https://www.twse.com.tw/rwd/zh/block/BFIAUU'; // 鉅額交易
const WAIT_MS = 2000; // 證交所 5 秒最多 3 次
export const MIN_LISTED = 800; // 上市大約 1,000 檔個股，一整天的行情至少有這麼多檔
const MIN_VOLUME = 0.8; // Yahoo 的成交量平常是官方的 95% 以上（官方含零股）；少兩成以上，多半是還沒更新好
const SAME_PRICE = 0.0004; // 股價差這麼多以內算一樣；最小的一檔是 0.05%

const number = (text) => Number(String(text).replaceAll(',', ''));
const chartOf = (json) => json?.chart?.result?.[0];
/**
 * 存下來的行情 → 日期 → 代號 → 行情。quotes-seed.json 是以前 Yahoo 漏掉、照抄前一天或寫錯的（股票, 日期），
 * 加上 2026/12 起每天的；之後每天的存在線上的 quotes.json
 */
export const readSeed = (json) =>
  new Map(
    Object.entries(json).map(([date, rows]) => [
      date,
      new Map(Object.entries(rows).map(([code, [open, high, low, close, volume, previousClose, grossVolume]]) => [code, { open, high, low, close, volume, previousClose, ...(grossVolume && { grossVolume }) }])),
    ]),
  );

/** 把某一天的行情變成要存的格式；codes 以外的不存 */
export const toRows = (quotes, codes) =>
  Object.fromEntries([...quotes].filter(([code]) => codes.has(code)).map(([code, { open, high, low, close, volume, previousClose, grossVolume }]) => [code, [open, high, low, close, volume, previousClose, ...(volume === null && grossVolume ? [grossVolume] : [])]]));

/**
 * 證交所某幾個月（YYYY/MM）的交易日；還沒有資料的月份是空的
 * 忙的時候會回假的「沒有資料」，所以空的要再問；那個月明明開盤過就丟出錯誤。少了整個月，那個月的除權息會全部記到今天，變成假的漲跌
 * @param hasTraded 這個月（YYYY/MM）在今天以前開盤過
 */
export async function loadTradingDays(months, getJson, hasTraded, waitMs = WAIT_MS) {
  const days = [];
  for (const month of months) {
    let rows = [];
    for (let tries = 0; tries < 3 && !rows.length; tries++) {
      rows = (await getJson(`${FMTQIK}?date=${month.replace('/', '')}01&response=json`)).data ?? [];
      await new Promise((r) => setTimeout(r, waitMs));
    }
    if (!rows.length && hasTraded(month)) throw new Error(`${month} 的交易日清單是空的`);
    for (const [date] of rows) {
      const [year, ...rest] = date.split('/');
      days.push([Number(year) + 1911, ...rest].join('/'));
    }
  }
  return days;
}

/** Yahoo 漏掉的日子：有列日期卻沒有收盤價的，加上 tradingDays 裡連日期都沒列的。更早的已經存在 quotes-seed.json */
export function missingDates(json, tradingDays = []) {
  const chart = chartOf(json);
  const closes = chart?.indicators?.quote?.[0]?.close ?? [];
  const dates = (chart?.timestamp ?? []).map(twDate);
  const absent = tradingDays.filter((date) => date > dates[0] && !dates.includes(date));
  return [...dates.filter((_, i) => !(closes[i] > 0)), ...absent];
}

/** Yahoo 最新一個有股價的日子；skip 是不算的日子（休市、今天還沒收盤） */
export function newestDate(json, skip) {
  const chart = chartOf(json);
  const closes = chart?.indicators?.quote?.[0]?.close ?? [];
  return (chart?.timestamp ?? []).map(twDate).findLast((date, i) => closes[i] > 0 && !skip.includes(date));
}

/**
 * Yahoo 多列的休市日：不在官方交易日裡的就是
 * 不能只看有沒有照抄前一天：真的交易日 Yahoo 也會照抄（2021/08/17 有 281 檔），那天就會整個被刪掉，帳本也對不起來
 * @param charts 天天都有成交的幾檔（0050、台積電）
 * @param openDays 官方的交易日，中間不能有缺；有缺的話 Yahoo 那天會有成交，丟出錯誤
 */
export function closedDates(charts, openDays) {
  const open = new Set(openDays);
  const [first, last] = [[...open].sort()[0], [...open].sort().at(-1)];
  const listed = new Set(charts.flatMap((chart) => (chartOf(chart)?.timestamp ?? []).map(twDate)));
  const known = [...listed].filter((date) => date >= first && date <= last && !open.has(date));
  const { traded, copied } = tradedDates(charts);
  const wrong = known.filter((date) => traded.has(date));
  if (wrong.length) throw new Error(`官方的交易日清單沒有 ${wrong.join('、')}，Yahoo 那天卻有成交`);
  return [...known, ...copied.filter((date) => date > last)].sort(); // 比官方最後一天還新的，只能用猜的
}

/**
 * Yahoo 哪幾天有成交（traded），哪幾天每一檔都是成交量 0、收盤價照抄前一天（copied）
 * 只有其中一檔照抄是停牌，不是休市
 */
export function tradedDates(charts) {
  const copied = new Set();
  const traded = new Set();
  for (const chart of charts.map(chartOf)) {
    const { close = [], volume = [] } = chart?.indicators?.quote?.[0] ?? {};
    let previous = null;
    (chart?.timestamp ?? []).forEach((time, i) => {
      if (!(close[i] > 0)) return;
      (volume[i] > 0 || close[i] !== previous ? traded : copied).add(twDate(time));
      previous = close[i];
    });
  }
  return { traded, copied: [...copied].filter((date) => !traded.has(date)).sort() };
}

/**
 * 證交所忙的時候會回「別天的報表」（2025/12/18 的曾經被當成別天），所以要核對報表上寫的日期
 * 日期寫在標題「115年12月24日 …」，櫃買中心寫在 date「115/12/24」；都沒寫的不檢查
 */
export function checkReportDate(report, date) {
  const tables = report?.tables ?? [];
  const dates = [report?.title, ...tables.flatMap((t) => [t.title, t.date])].flatMap((text) => {
    const [, y, m, d] = /^(\d+)[年/](\d+)[月/](\d+)/.exec(text ?? '') ?? [];
    return d ? [`${Number(y) + 1911}/${m}/${d}`] : [];
  });
  if (dates.length && !dates.includes(date)) throw new Error(`要 ${date} 的報表，拿到的是 ${dates[0]} 的`);
}

/**
 * 同樣是忙的時候，有些列的數字會跑到隔壁欄，隔一下重抓就正常。所以每一列都要核對，有一列對不起來就整份不用
 * @param isRight 這一列的數字對不對得起來
 */
export function checkRows(rows, isRight) {
  const wrong = rows.filter((row) => !isRight(row));
  if (wrong.length) throw new Error(`有 ${wrong.length} 列的數字對不起來，例如 ${wrong[0].slice(0, 2).join(' ')}`);
}

/** 每日收盤行情 → 代號對應的開高低收量和前一天收盤價；休市或格式不對時回傳空的 */
export function parseQuotes(json) {
  const table = json?.tables?.find((t) => t.fields?.includes('證券代號') && t.fields.includes('收盤價'));
  if (json?.stat !== 'OK' || !table) return new Map();
  const [code, open, high, low, close, volume, sign, change] = ['證券代號', '開盤價', '最高價', '最低價', '收盤價', '成交股數', '漲跌(+/-)', '漲跌價差'].map((f) =>
    table.fields.indexOf(f),
  );
  /** 收盤價減掉漲跌就是前一天收盤價；除權息那天寫 X，不能這樣算，給 null */
  const previousClose = (row) => {
    const mark = String(row[sign]).replace(/<[^>]*>/g, '').trim();
    return mark === 'X' ? null : number(row[close]) - number(`${mark}${row[change]}`);
  };
  const traded = table.data.filter((row) => String(row[close]).trim() !== '--'); // 沒成交的寫「--」
  checkRows(traded, (row) => [open, close].every((i) => number(row[low]) <= number(row[i]) && number(row[i]) <= number(row[high])));
  return new Map(
    traded.map((row) => [
      row[code],
      { open: number(row[open]), high: number(row[high]), low: number(row[low]), close: number(row[close]), volume: number(row[volume]), previousClose: previousClose(row) },
    ]),
  );
}

/** 鉅額交易日報 → 代號 → 當天鉅額成交幾股（同一檔可能有好幾筆） */
export function parseBlocks(json) {
  const [code, shares] = ['證券代號', '成交股數'].map((f) => json?.fields?.indexOf(f) ?? -1);
  // 2023/07 以來每個交易日最少 4 筆，沒有資料就是抓取失敗
  if (code < 0 || shares < 0 || !json.data?.length) throw new Error(`沒有資料（${json?.stat}）`);
  const blocks = new Map();
  for (const row of json.data) blocks.set(row[code].trim(), (blocks.get(row[code].trim()) ?? 0) + number(row[shares]));
  return blocks;
}

/**
 * 成交量扣掉鉅額交易（直接修改 rows）：2026/12/10 永崴投控一筆 5,974 張，不扣的話那天會變成平常的 17.8 倍，誤判成爆量
 * 抓不到就把成交量寫成 null，代表不知道，之後用 Yahoo 的；Yahoo 也沒有才用含鉅額的（grossVolume）
 */
async function subtractBlocks(rows, date, getJson, waitMs) {
  let blocks = null;
  for (let tries = 0; tries < 3 && !blocks; tries++) {
    try {
      const report = await getJson(`${BFIAUU}?date=${date.replaceAll('/', '')}&selectType=S&response=json`);
      checkReportDate(report, date);
      blocks = parseBlocks(report);
    } catch (e) {
      if (tries === 2) console.warn(`::warning::${date} 的鉅額交易抓不到，成交量先用 Yahoo 的：${e.message}`);
    }
    await new Promise((r) => setTimeout(r, waitMs));
  }
  for (const [code, quote] of rows) {
    if (blocks) quote.volume = Math.max(0, quote.volume - (blocks.get(code) ?? 0));
    else [quote.volume, quote.grossVolume] = [null, quote.volume];
  }
}

/**
 * 依序抓幾天的行情：日期 → 代號 → 開高低收量；證交所說沒有資料的（休市、還沒公布）就跳過
 * 連不上、或一直給錯的報表就丟出錯誤：少了一天，均線、最高價、出場價都會算錯，寧可先不更新
 * @param isOpen 確定有開盤的日子；證交所說沒有資料，是假的，一樣要丟出錯誤
 * @param minListed 至少要有幾檔；只給一部分的報表不能用
 */
export async function loadQuotes(dates, getJson, { waitMs = WAIT_MS, isOpen = () => false, minListed = MIN_LISTED } = {}) {
  const quotes = new Map();
  for (const date of dates) {
    let error = null;
    for (let tries = 0; tries < 2 && !quotes.has(date); tries++) {
      try {
        error = null;
        const report = await getJson(`${MI_INDEX}?date=${date.replaceAll('/', '')}&type=ALLBUT0999&response=json`);
        checkReportDate(report, date);
        const rows = parseQuotes(report);
        if (rows.size ? rows.size < minListed : isOpen(date)) throw new Error(rows.size ? `只有 ${rows.size} 檔，不完整` : `那天有開盤，卻說「${report?.stat}」`);
        if (rows.size) quotes.set(date, rows);
      } catch (e) {
        error = e;
      }
      await new Promise((r) => setTimeout(r, waitMs));
    }
    if (error) throw new Error(`${date} 的證交所行情抓不到：${error.message}`);
    if (quotes.has(date)) await subtractBlocks(quotes.get(date), date, getJson, waitMs);
  }
  return quotes;
}

/**
 * 每日行情標成除權息的個股：日期 → 代號
 * 上市的「X」是不比價（previousClose 是 null），前一天沒有成交的冷門股也會標，所以要另外確認
 * @param isSure 這檔那天真的可能是除權息：前一天有成交，或預告過
 */
export function markedExDates(quotes, isSure = () => true) {
  const marked = [...quotes].map(([date, rows]) => [date, [...rows].filter(([code, { previousClose }]) => previousClose === null && isSure(date, code)).map(([code]) => code)]);
  return Object.fromEntries(marked.filter(([, codes]) => codes.length));
}

/**
 * 除息那天、或前一天沒有成交的，報表上看不出前一天的收盤價，用存下來的補上（直接修改 quotes）
 * 不補的話，換算比例只能看 Yahoo 那天的收盤價，它剛好寫錯就會多出假的漲跌（6183 在 2022/08/22）
 * @param from 從這天起，每個交易日都有存
 * @param isResized 那天股數有沒有變（除權、減資）；有變的前後不能直接比，不補
 */
export function fillPreviousCloses(quotes, from, isResized) {
  const last = new Map();
  for (const date of [...quotes.keys()].filter((d) => d >= from).sort()) {
    for (const [code, quote] of quotes.get(date)) {
      const previous = last.get(code);
      // 差三成以上的是分割（0050 的分割不在除權息清單上），前後也不能直接比
      if (Math.abs(quote.close / previous - 1) < 0.3 && !isResized(date, code)) quote.previousClose ??= previous;
      last.set(code, quote.close);
    }
  }
}

/** Yahoo 連日期都沒列的日子，先插一筆空的；比這檔最早的資料還早的不用（那時還沒上市） */
function insertDates(times, lists, dates) {
  const listed = new Set(times.map(twDate));
  const first = twDate(times[0]);
  for (const date of dates) {
    if (listed.has(date) || !(date > first)) continue;
    const next = times.findIndex((time) => twDate(time) > date);
    const at = next < 0 ? times.length : next;
    times.splice(at, 0, Date.parse(`${date.replaceAll('/', '-')}T01:00:00Z`) / 1000); // 台灣早上 9 點
    for (const list of lists) list?.splice(at, 0, null);
  }
}

/**
 * 有證交所行情的日子，一律用證交所的（直接修改傳進來的物件）；Yahoo 連日期都沒列的就插進去
 * Yahoo 的舊股價會因為後來的配股、減資一起縮放，所以證交所的股價要先換算成同樣的比例，不然會多出假的漲跌
 */
export function applyQuotes(json, code, quotes) {
  const chart = chartOf(json);
  const bars = chart?.indicators?.quote?.[0];
  if (!bars?.close) return json;
  const adjusted = chart.indicators.adjclose?.[0]?.adjclose;
  insertDates(chart.timestamp, [...Object.values(bars), adjusted], quotes.keys());
  /** 某一天的還原係數（還原價 ÷ 原始價）；沒有這一天就回傳 undefined */
  const rate = (i) => (bars.close[i] > 0 && adjusted?.[i] > 0 ? adjusted[i] / bars.close[i] : undefined);
  const last = chart.timestamp.length - 1;
  chart.timestamp.forEach((time, i) => {
    const quote = quotes.get(twDate(time))?.get(code);
    if (!quote) return;
    // 縮放的比例和前一天一樣；除權息那天算不出來，就看 Yahoo 那天的股價是官方的幾倍（沒有成交量的是照抄前一天的，不能看）。最新一天沒有縮放
    const sameAsBefore = quote.previousClose > 0 && bars.close[i - 1] > 0 ? bars.close[i - 1] / quote.previousClose : undefined;
    const ofYahoo = bars.close[i] > 0 && bars.volume?.[i] > 0 ? bars.close[i] / quote.close : undefined;
    const scale = i === last ? 1 : (sameAsBefore ?? ofYahoo ?? 1);
    const factor = i === last ? 1 : (rate(i) ?? (sameAsBefore && rate(i - 1)) ?? rate(i + 1) ?? rate(i - 1) ?? 1);
    // 官方的成交量含零股，所以留 Yahoo 的；它的收盤價不對、或量少很多，是還沒更新好，才用官方的（已經扣掉鉅額交易）
    // 不知道鉅額有多少（null）又沒有 Yahoo 的，先用含鉅額的；寫太小的話，每一檔都會變成太冷門，買單就空了
    const volume = (quote.volume ?? quote.grossVolume ?? 1) / scale;
    const isUpdated = Math.abs(bars.close[i] / (quote.close * scale) - 1) < SAME_PRICE && bars.volume?.[i] >= volume * MIN_VOLUME;
    if (bars.volume && !(quote.volume === null ? bars.volume[i] > 0 : isUpdated)) bars.volume[i] = volume;
    for (const key of ['open', 'high', 'low', 'close']) if (bars[key]) bars[key][i] = quote[key] * scale;
    if (adjusted) adjusted[i] = bars.close[i] * factor;
  });
  return json;
}
