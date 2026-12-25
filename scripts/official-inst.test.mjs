// 執行：npm run test:scripts（不會連網路）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, findDifferences, officialValues, savedValues } from './official-inst.mjs';

const DAY = '2026-12-24';
const codes = Array.from({ length: 600 }, (_, i) => String(1101 + i));
/** 存檔：買賣超（外資 1＋投信 2＋自營商 3＝6）和外資持股（100 股） */
const flows = codes.map((c) => `${DAY},${c},名,1,2,3,TWSE`).join('\n');
const foreign = codes.map((c) => `${DAY},${c},名,TWSE,1000,100,10.0`).join('\n');
/** 官方：前 wrong 檔的數字不一樣 */
const official = (column, value, wrong = 0, date = '115年12月24日 報表') => ({
  title: date,
  fields: ['證券代號', '證券名稱', column],
  data: codes.map((c, i) => [c, '名', i < wrong ? '9,999' : value]),
});
const run = async (otcForeign) => {
  const asked = [];
  const getJson = async (url) => {
    asked.push(url);
    if (url.includes('/insti/qfii')) return otcForeign(asked.filter((u) => u.includes('/insti/qfii')).length);
    return url.includes('MI_QFIIS') ? official('全體外資及陸資持有股數', '100') : official('三大法人買賣超股數', '6');
  };
  const problems = await findDifferences(DAY, { getText: async (url) => (url.includes('flows') ? flows : foreign), getJson, waitMs: 0 });
  return { problems, asked: asked.length };
};
const same = () => official('僑外資及陸資持有股數(C)', '100');

test('從存檔拿出某一天的數字；名稱裡有逗號也沒關係', () => {
  const csv = `date,code\n2026-12-23,2330,台積電,9,9,9,TWSE\n${DAY},2330,"台,積電",10,-3,2,TWSE\r\n`;
  assert.deepEqual([...savedValues(csv, DAY, (row) => Number(row.at(-4)) + Number(row.at(-3)) + Number(row.at(-2)))], [['2330', 9]]);
});

test('官方報表：找得到欄位、日期要對', () => {
  const report = { tables: [{ date: '115/12/24', fields: ['排行', '代號', '名稱', '僑外資及陸資尚可投資股數B=A*F-C', '僑外資及陸資持有股數(C)'], data: [['1', '8050 ', '廣積', '1', '33,933,517']] }] };
  assert.deepEqual([...officialValues(report, DAY, '持有股數')], [['8050', 33933517]]);
  assert.throws(() => officialValues(report, '2026-12-23', '持有股數'), /拿到的是/);
  assert.throws(() => officialValues(report, DAY, '買賣超'), /沒有「買賣超」這一欄/);
});

test('少數幾檔不同是正常的，超過 1% 或檔數太少才算有問題', () => {
  const values = (wrong) => new Map(codes.map((c, i) => [c, i < wrong ? 1 : 2]));
  assert.equal(compare(values(0), values(6)), null);
  assert.equal(compare(values(0), values(7)), '有 7 檔和官方不同，例如 1101、1102、1103');
  assert.match(compare(new Map([['1101', 1]]), values(0)), /只有 1 檔/);
});

test('四份都一樣就沒有問題，每份只問一次', async () => {
  assert.deepEqual(await run(same), { problems: [], asked: 4 });
});

test('官方偶爾給舊版：再問一次就一樣，不算問題；一直不同才算', async () => {
  const wrong = () => official('僑外資及陸資持有股數(C)', '100', 235);
  assert.deepEqual(await run((n) => (n === 1 ? wrong() : same())), { problems: [], asked: 5 });
  assert.deepEqual(await run(wrong), { problems: ['2026-12-24 的上櫃外資持股有 235 檔和官方不同，例如 1101、1102、1103'], asked: 6 });
});

test('官方連不上只提醒，不算資料有問題', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const down = () => {
    throw new Error('timeout');
  };
  assert.deepEqual(await run(down), { problems: [], asked: 6 });
  assert.equal(warn.mock.callCount(), 3);
});
