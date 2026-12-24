// Yahoo 的日期會有兩種錯：漏掉某一天（最新一天常在半夜暫時不見），用證交所的每日收盤行情補上；
// 多出休市日（颱風假常見），找出來不算
const MI_INDEX = 'https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX';
const WAIT_MS = 2000; // 證交所 5 秒最多 3 次

const number = (text) => Number(String(text).replaceAll(',', ''));
const chartOf = (json) => json?.chart?.result?.[0];
/** 時間戳 → 台灣日期 YYYY/MM/DD */
const twDate = (seconds) => new Date((seconds + 8 * 3600) * 1000).toISOString().slice(0, 10).replaceAll('-', '/');

/** Yahoo 的資料裡，有這一天、卻沒有收盤價的日期 */
export function missingDates(json) {
  const chart = chartOf(json);
  const closes = chart?.indicators?.quote?.[0]?.close ?? [];
  return (chart?.timestamp ?? []).flatMap((time, i) => (closes[i] > 0 ? [] : [twDate(time)]));
}

/**
 * Yahoo 多列的休市日：成交量 0、收盤價照抄前一天
 * @param charts 天天都有成交的幾檔（0050、台積電）；只有其中一檔這樣是停牌，不是休市
 */
export function closedDates(charts) {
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
  return [...copied].filter((date) => !traded.has(date)).sort();
}

/** 每日收盤行情 → 代號對應的開高低收量；休市或格式不對時回傳空的 */
export function parseQuotes(json) {
  const table = json?.tables?.find((t) => t.fields?.includes('證券代號') && t.fields.includes('收盤價'));
  if (json?.stat !== 'OK' || !table) return new Map();
  const [code, open, high, low, close, volume] = ['證券代號', '開盤價', '最高價', '最低價', '收盤價', '成交股數'].map((f) => table.fields.indexOf(f));
  return new Map(
    table.data
      .filter((row) => number(row[close]) > 0) // 沒成交的寫「--」
      .map((row) => [row[code], { open: number(row[open]), high: number(row[high]), low: number(row[low]), close: number(row[close]), volume: number(row[volume]) }]),
  );
}

/** 依序抓幾天的行情：日期 → 代號 → 開高低收量 */
export async function loadQuotes(dates, getJson, waitMs = WAIT_MS) {
  const quotes = new Map();
  for (const date of dates) {
    if (quotes.size) await new Promise((r) => setTimeout(r, waitMs));
    quotes.set(date, parseQuotes(await getJson(`${MI_INDEX}?date=${date.replaceAll('/', '')}&type=ALLBUT0999&response=json`)));
  }
  return quotes;
}

/** 把漏掉的日子補進 Yahoo 的資料（直接修改傳進來的物件） */
export function fillMissing(json, code, quotes) {
  const chart = chartOf(json);
  const bars = chart?.indicators?.quote?.[0];
  if (!bars?.close) return json;
  const adjusted = chart.indicators.adjclose?.[0]?.adjclose;
  /** 某一天的還原係數（還原價 ÷ 原始價）；沒有這一天就回傳 undefined */
  const rate = (i) => (bars.close[i] > 0 && adjusted?.[i] > 0 ? adjusted[i] / bars.close[i] : undefined);
  chart.timestamp.forEach((time, i) => {
    const quote = bars.close[i] > 0 ? undefined : quotes.get(twDate(time))?.get(code);
    if (!quote) return;
    for (const key of ['open', 'high', 'low', 'close', 'volume']) if (bars[key]) bars[key][i] = quote[key];
    if (adjusted) adjusted[i] = quote.close * (rate(i + 1) ?? (i === chart.timestamp.length - 1 ? 1 : (rate(i - 1) ?? 1)));
  });
  return json;
}
