// 證交所每年 12 月公布的休市日。網頁用來判斷「今天該不該有新資料」和「下個交易日是哪天」
// 部署時換成最新的（build-trades.mjs 會呼叫）；抓不到就用程式裡原本那份
import { readFile, writeFile } from 'node:fs/promises';

const FILE = new URL('../src/app/@service/holidays.json', import.meta.url);
const REPORT = 'https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?response=json&date=';
const MIN_DAYS = 10; // 一年大約有 14～20 個平日休市，太少就是資料不對
const WAIT_MS = 2000; // 證交所 5 秒最多 3 次

/** 公告裡也列了「開始交易日」「最後交易日」，那幾天有開盤；同樣名稱但說明寫「市場無交易」的沒有 */
const isOpen = (name, note) => name.endsWith('交易日') && note.startsWith(name.slice(0, -1));
const isWeekday = (date) => new Date(date).getUTCDay() % 6 !== 0;

/** 一年份的公告 → 休市的平日（YYYY/MM/DD，舊到新） */
export function closedWeekdays(report) {
  const days = (report?.data ?? [])
    .filter(([date, name, note]) => isWeekday(date) && !isOpen(name.trim(), note.trim()))
    .map(([date]) => date.replaceAll('-', '/'));
  return [...new Set(days)].sort();
}

/** 把今年和明年換成證交所公布的；抓不到、年份不對或太少的那年就留著原本的 */
export async function mergeHolidays(saved, year, getJson, waitMs = WAIT_MS) {
  let days = saved;
  for (const y of [year, year + 1]) {
    const report = await getJson(`${REPORT}${y}0101`).catch(() => null);
    const latest = report?.queryYear === y ? closedWeekdays(report) : [];
    if (latest.length >= MIN_DAYS) days = [...days.filter((date) => !date.startsWith(`${y}/`)), ...latest].sort();
    await new Promise((r) => setTimeout(r, waitMs));
  }
  return days;
}

/** 更新程式裡的休市日 */
export async function updateHolidays(year, getJson) {
  const saved = JSON.parse(await readFile(FILE, 'utf8'));
  const days = await mergeHolidays(saved, year, getJson);
  if (String(days) === String(saved)) return;
  await writeFile(FILE, `${JSON.stringify(days, null, 2)}\n`);
  console.log(`休市日有更新，現在有 ${days.length} 天，最後一天是 ${days.at(-1)}`);
}
