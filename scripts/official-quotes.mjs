// Yahoo 的日期會有兩種錯：漏掉某一天（最新一天常在半夜暫時不見），用證交所的每日收盤行情補上；
// 多出休市日（颱風假常見），找出來不算
const MI_INDEX = 'https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX';
const FMTQIK = 'https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK';
const WAIT_MS = 2000; // 證交所 5 秒最多 3 次

const number = (text) => Number(String(text).replaceAll(',', ''));
const chartOf = (json) => json?.chart?.result?.[0];
/** quotes-seed.json：以前 Yahoo 漏掉、或照抄前一天的（股票, 日期），用證交所的行情存起來，不用每次部署都問 → 日期 → 代號 → 行情 */
export const readSeed = (json) =>
  new Map(
    Object.entries(json).map(([date, rows]) => [
      date,
      new Map(Object.entries(rows).map(([code, [open, high, low, close, volume, previousClose]]) => [code, { open, high, low, close, volume, previousClose }])),
    ]),
  );

/** 時間戳 → 台灣日期 YYYY/MM/DD */
const twDate = (seconds) => new Date((seconds + 8 * 3600) * 1000).toISOString().slice(0, 10).replaceAll('-', '/');

/** 證交所某幾個月（YYYY/MM）的交易日；還沒有資料的月份是空的 */
export async function loadTradingDays(months, getJson, waitMs = WAIT_MS) {
  const days = [];
  for (const month of months) {
    const { data = [] } = await getJson(`${FMTQIK}?date=${month.replace('/', '')}01&response=json`);
    for (const [date] of data) {
      const [year, ...rest] = date.split('/');
      days.push([Number(year) + 1911, ...rest].join('/'));
    }
    await new Promise((r) => setTimeout(r, waitMs));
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

/**
 * 依序抓幾天的行情：日期 → 代號 → 開高低收量；證交所說沒有資料的（休市、還沒公布）就跳過
 * 連不上、或一直給錯的報表就丟出錯誤：少了一天，均線、最高價、出場價都會算錯，寧可先不更新
 */
export async function loadQuotes(dates, getJson, waitMs = WAIT_MS) {
  const quotes = new Map();
  for (const date of dates) {
    let error = null;
    for (let tries = 0; tries < 2 && !quotes.has(date); tries++) {
      try {
        error = null;
        const report = await getJson(`${MI_INDEX}?date=${date.replaceAll('/', '')}&type=ALLBUT0999&response=json`);
        checkReportDate(report, date);
        const rows = parseQuotes(report);
        if (rows.size) quotes.set(date, rows);
      } catch (e) {
        error = e;
      }
      await new Promise((r) => setTimeout(r, waitMs));
    }
    if (error) throw new Error(`${date} 的證交所行情抓不到：${error.message}`);
  }
  return quotes;
}

/** Yahoo 連日期都沒列的日子，先插一筆空的；比這檔最早的資料還早的不用（那時還沒上市） */
function insertDates(times, lists, dates) {
  for (const date of dates) {
    const listed = times.map(twDate);
    if (listed.includes(date) || !(date > listed[0])) continue;
    const next = listed.findIndex((d) => d > date);
    const at = next < 0 ? times.length : next;
    times.splice(at, 0, Date.parse(`${date.replaceAll('/', '-')}T01:00:00Z`) / 1000); // 台灣早上 9 點
    for (const list of lists) list?.splice(at, 0, null);
  }
}

/**
 * 把 quotes 裡的日子補進 Yahoo 的資料（直接修改傳進來的物件）：漏掉的、照抄前一天的才補，正常的不動；
 * 最新一天一律換成證交所的，因為傍晚部署時 Yahoo 可能還沒更新好
 * Yahoo 的舊股價會因為後來的配股、減資一起縮放，所以證交所的股價要先換算成同樣的比例，不然會多出假的漲跌
 */
export function fillMissing(json, code, quotes) {
  const chart = chartOf(json);
  const bars = chart?.indicators?.quote?.[0];
  if (!bars?.close) return json;
  const adjusted = chart.indicators.adjclose?.[0]?.adjclose;
  insertDates(chart.timestamp, [...Object.values(bars), adjusted], quotes.keys());
  /** 某一天的還原係數（還原價 ÷ 原始價）；沒有這一天就回傳 undefined */
  const rate = (i) => (bars.close[i] > 0 && adjusted?.[i] > 0 ? adjusted[i] / bars.close[i] : undefined);
  /** 有開盤，Yahoo 卻給假的：沒有成交量、收盤價照抄前一天（2021/08/17 有六成的股票這樣） */
  const isCopied = (i) => !(bars.volume?.[i] > 0) && bars.close[i] === bars.close[i - 1];
  const last = chart.timestamp.length - 1;
  chart.timestamp.forEach((time, i) => {
    const quote = quotes.get(twDate(time))?.get(code);
    if (!quote || (i < last && bars.close[i] > 0 && !isCopied(i))) return;
    // 比例和還原係數都跟前一天一樣；那天除權息的話，還原係數跟後一天一樣。最新一天沒有縮放，都是 1
    const isSameAsBefore = i < last && quote.previousClose > 0 && bars.close[i - 1] > 0;
    const scale = isSameAsBefore ? bars.close[i - 1] / quote.previousClose : 1;
    const factor = i === last ? 1 : ((isSameAsBefore ? rate(i - 1) : undefined) ?? rate(i + 1) ?? rate(i - 1) ?? 1);
    for (const key of ['open', 'high', 'low', 'close']) if (bars[key]) bars[key][i] = quote[key] * scale;
    // 成交量兩邊平常差 1% 左右（零股），留 Yahoo 的，隔天重算才會一樣；少很多就是 Yahoo 還沒更新好
    if (bars.volume && !(bars.volume[i] > quote.volume * 0.9)) bars.volume[i] = quote.volume;
    if (adjusted) adjusted[i] = bars.close[i] * factor;
  });
  return json;
}
