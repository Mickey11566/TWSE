import type { FreshnessNote } from '../models/plan.model';

/** 每個交易日約 18:45 更新，最晚抓 19:30；單位是分鐘 */
const UPDATED_BY = 19 * 60 + 30;
const MARKET_OPEN = 9 * 60;
/** 籌碼每週更新，平常最多差 11 天；連假那週會差到 15 天 */
const CHIP_MAX_DAYS = 16;

/**
 * 資料是不是最新的；沒問題就回傳 null
 * 沒有假日表，所以平日休市也會提醒，文字會寫「或那天休市」
 * @param dataDate 資料基準日 YYYY/MM/DD
 * @param name 這份資料叫什麼
 */
export function freshnessNote(dataDate: string, now = new Date(), name = '操作單'): FreshnessNote | null {
  const taipei = new Date(now.getTime() + 8 * 3600_000); // 加 8 小時後用 UTC 讀，就是台灣時間
  const minutes = taipei.getUTCHours() * 60 + taipei.getUTCMinutes();

  // 最近一個應該已經更新完的平日
  const expected = new Date(taipei);
  if (minutes < UPDATED_BY) expected.setUTCDate(expected.getUTCDate() - 1);
  while (isWeekend(expected)) expected.setUTCDate(expected.getUTCDate() - 1);

  if (dataDate < format(expected)) {
    return { isWarning: true, text: `資料只到 ${dataDate}，${format(expected)} 的還沒更新，或那天休市。確認後再照著做。` };
  }
  if (dataDate < format(taipei) && !isWeekend(taipei) && minutes >= MARKET_OPEN) {
    return { isWarning: false, text: `這是 ${dataDate} 收盤後的${name}，給今天用的。今晚 7 點左右會換成新的。` };
  }
  return null;
}

/** 籌碼資料是不是太舊了；沒有籌碼資料也算 */
export function isChipStale(chipDate: string | null, dataDate: string): boolean {
  return !chipDate || (Date.parse(dataDate) - Date.parse(chipDate)) / 86_400_000 > CHIP_MAX_DAYS;
}

const isWeekend = (date: Date) => date.getUTCDay() % 6 === 0;
const format = (date: Date) => date.toISOString().slice(0, 10).replaceAll('-', '/');
