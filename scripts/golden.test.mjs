// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ANSWER, solve } from './golden.mjs';

test('用真實資料算出來的買賣，和標準答案一模一樣（規則真的要改時，看 golden.mjs 開頭的說明）', async () => {
  assert.deepEqual(JSON.parse(JSON.stringify(await solve())), JSON.parse(await readFile(ANSWER, 'utf8')));
});
