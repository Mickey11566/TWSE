import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closedWeekdays, mergeHolidays } from './holidays.mjs';

const report = (year, data) => ({ stat: 'ok', queryYear: year, data });

test('有開盤的「開始交易日」「最後交易日」不算休市；週末不列', () => {
  const data = [
    ['2027-01-01', '中華民國開國紀念日', '依規定放假1日。'],
    ['2027-01-04', '國曆新年開始交易日', '國曆新年開始交易。'],
    ['2027-02-01', '農曆春節前最後交易日', '農曆春節前最後交易。\r\n2月2日及2月3日市場無交易，僅辦理結算交割作業。\r\n'],
    ['2027-02-02', '市場無交易，僅辦理結算交割作業。', ''],
    ['2027-02-06', '農曆除夕及春節', '依規定放假。'], // 星期六
    ['2027-02-11', '農曆春節後開始交易日', '農曆春節後開始交易。'],
  ];
  assert.deepEqual(closedWeekdays(report(2027, data)), ['2027/01/01', '2027/02/02']);
});

test('2022 年的寫法：名稱一樣是「最後交易日」，說明寫市場無交易的才是休市', () => {
  const data = [
    ['2022-01-26', '農曆春節前最後交易日', '農曆春節前最後交易。'],
    ['2022-01-27', '農曆春節前最後交易日', '1月27日市場無交易，僅辦理結算交割作業。'],
  ];
  assert.deepEqual(closedWeekdays(report(2022, data)), ['2022/01/27']);
});

test('換成最新公布的；抓不到、年份不對、太少的那年留著原本的', async () => {
  const saved = ['2026/12/25', '2027/01/01', '2028/01/03'];
  const latest = Array.from({ length: 12 }, (_, i) => [`2027-03-${String(i + 1).padStart(2, '0')}`, '放假', '']);
  const from = (answers) => (url) => Promise.resolve(answers[/date=(\d{4})/.exec(url)[1]] ?? Promise.reject(new Error('404')));

  const merged = await mergeHolidays(saved, 2027, from({ 2027: report(2027, latest) }), 0);
  assert.equal(merged[0], '2026/12/25'); // 去年的留著
  assert.ok(merged.includes('2027/03/01') && !merged.includes('2027/01/01'));
  assert.equal(merged.at(-1), '2028/01/03'); // 明年的抓不到，留著原本的

  assert.deepEqual(await mergeHolidays(saved, 2027, from({}), 0), saved);
  assert.deepEqual(await mergeHolidays(saved, 2027, from({ 2027: report(2026, latest) }), 0), saved);
  assert.deepEqual(await mergeHolidays(saved, 2027, from({ 2027: report(2027, latest.slice(0, 3)) }), 0), saved);
});
