import type { FreshnessNote } from '../models/plan.model';
import { isTradingDay, previousTradingDay, taipeiDate } from './trading-days';

/** 每個交易日約 18:45 更新，最晚抓 19:30；單位是分鐘 */
const UPDATED_BY = 19 * 60 + 30;
const MARKET_OPEN = 9 * 60;
/** 籌碼每週更新，平常最多差 11 天；連假那週會差到 15 天 */
const CHIP_MAX_DAYS = 16;

/**
 * 資料是不是最新的；沒問題就回傳 null
 * 國定假日不會提醒；颱風假事先不知道，文字會寫「或那天臨時休市」
 * @param dataDate 資料基準日 YYYY/MM/DD
 * @param name 這份資料叫什麼
 * @param advice 資料沒更新時要怎麼辦
 */
export function freshnessNote(dataDate: string, now = new Date(), name = '操作單', advice = '確認後再照著做。'): FreshnessNote | null {
  const today = taipeiDate(now);
  const minutes = ((now.getUTCHours() + 8) % 24) * 60 + now.getUTCMinutes(); // 台灣時間

  // 最近一個應該已經更新完的交易日
  const isUpdated = isTradingDay(today) && minutes >= UPDATED_BY;
  const expected = isUpdated ? today : previousTradingDay(today);

  if (dataDate < expected) {
    return { isWarning: true, text: `資料只到 ${dataDate}，${expected} 的還沒更新，或那天臨時休市（例如颱風）。${advice}` };
  }
  if (dataDate < today && isTradingDay(today) && minutes >= MARKET_OPEN) {
    return { isWarning: false, text: `這是 ${dataDate} 收盤後的${name}，給今天用的。今晚 7 點左右會換成新的。` };
  }
  return null;
}

/** 籌碼資料是不是太舊了；沒有籌碼資料也算 */
export function isChipStale(chipDate: string | null, dataDate: string): boolean {
  return !chipDate || (Date.parse(dataDate) - Date.parse(chipDate)) / 86_400_000 > CHIP_MAX_DAYS;
}
