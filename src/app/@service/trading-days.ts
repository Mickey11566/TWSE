import HOLIDAYS from './holidays.json'; // 證交所公布的休市日，部署時由 scripts/holidays.mjs 換成最新的

// 日期都是 YYYY/MM/DD。颱風假事先不知道，會當成有開盤
const DAY = 86_400_000;
const WEEKDAYS = '日一二三四五六';
const closed = new Set<string>(HOLIDAYS);

const timeOf = (date: string) => Date.parse(date.replaceAll('/', '-'));
const weekdayOf = (date: string) => new Date(timeOf(date)).getUTCDay();
const addDays = (date: string, days: number) => new Date(timeOf(date) + days * DAY).toISOString().slice(0, 10).replaceAll('-', '/');

/** 台灣的今天 */
export const taipeiDate = (now = new Date()): string => now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).replaceAll('-', '/');

/** 這天有沒有開盤 */
export const isTradingDay = (date: string): boolean => weekdayOf(date) % 6 !== 0 && !closed.has(date);

/** 這天之後的第一個交易日 */
export function nextTradingDay(date: string): string {
  do date = addDays(date, 1);
  while (!isTradingDay(date));
  return date;
}

/** 這天之前的最後一個交易日 */
export function previousTradingDay(date: string): string {
  do date = addDays(date, -1);
  while (!isTradingDay(date));
  return date;
}

/** 「12/28（一）」 */
export const shortDate = (date: string): string => `${date.slice(5)}（${WEEKDAYS[weekdayOf(date)]}）`;
