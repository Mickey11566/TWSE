// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAll } from './run-all.mjs';

test('每一項都做一次，同時不超過上限', async () => {
  const done = [];
  let running = 0;
  let most = 0;
  const failed = await runAll([1, 2, 3, 4, 5, 6, 7], async (n) => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 1));
    running--;
    done.push(n);
  }, { workers: 3 });
  assert.deepEqual([failed, done.length, most], [[], 7, 3]);
});

test('預設再試兩次，先等 5 秒、再等 15 秒', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let tried = 0;
  const running = runAll(['2330'], async () => {
    tried++;
    throw new Error('HTTP 429');
  });
  for (const wait of [5000, 15_000]) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(wait);
  }
  assert.deepEqual([(await running).length, tried], [1, 3]);
});

test('失敗的才重試，一直失敗的要說是哪一項、為什麼', async () => {
  const tried = [];
  const failed = await runAll(['2330', '6214', '4961'], async (code) => {
    tried.push(code);
    if (code === '4961' || (code === '6214' && tried.length < 4)) throw new Error(`${code} HTTP 429`);
  }, { waits: [0, 0] });
  assert.deepEqual(failed.map((f) => [f.item, f.error.message]), [['4961', '4961 HTTP 429']]);
  assert.deepEqual(tried.toSorted(), ['2330', '4961', '4961', '4961', '6214', '6214']);
});
