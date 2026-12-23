// 執行：node --test cloudflare/scheduler/worker.test.mjs（假的 GitHub，不會真的觸發）
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { JOBS, tick } from './worker.js';

const tw = (hhmm) => Date.parse(`2026-12-23T${hhmm}:00+08:00`);
const [INST, AI, WARRANT] = JOBS.map((j) => j.repo);
const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));

const run = (conclusion, end) => ({
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
  updated_at: end && new Date(tw(end)).toISOString(),
});

/** runs：各專案今天的紀錄；broken：查詢會失敗的專案。回傳被啟動的專案 */
async function start(hhmm, runs = {}, broken = []) {
  const started = [];
  const urls = [];
  globalThis.fetch = async (url, init) => {
    urls.push(url);
    const repo = url.split('/')[5];
    if (init.method === 'POST') {
      started.push({ repo, body: JSON.parse(init.body) });
      return new Response(null, { status: 204 });
    }
    if (broken.includes(repo)) return new Response('{}', { status: 500 });
    return Response.json({ workflow_runs: runs[repo] ?? [] });
  };
  let error;
  await tick('test', tw(hhmm)).catch((e) => (error = e.message));
  return { repos: started.map((s) => s.repo), started, urls, error };
}

test('18:00 只啟動法人，且不帶它不支援的參數', async () => {
  const r = await start('18:00');
  assert.deepEqual(r.started, [{ repo: INST, body: { ref: 'main' } }]);
});

test('只查今天台灣 17:00 之後的紀錄', async () => {
  const { urls } = await start('18:00');
  assert.match(decodeURIComponent(urls[0]), /created=>=2026-12-23T09:00:00Z/);
});

test('法人執行中，AI 報表先等', async () => {
  assert.deepEqual((await start('18:10', { [INST]: [run(null)] })).repos, []);
});

test('法人剛完成先等發布，下一次才啟動 AI 報表', async () => {
  const runs = { [INST]: [run('success', '18:18')] };
  assert.deepEqual((await start('18:20', runs)).repos, []);
  const r = await start('18:30', runs);
  assert.deepEqual(r.started, [{ repo: AI, body: { ref: 'main', inputs: { scheduled: 'true' } } }]);
});

test('法人失敗會重試，滿 3 次就停止並回報', async () => {
  const bad = run('failure', '18:15');
  assert.deepEqual((await start('18:20', { [INST]: [bad] })).repos, [INST]);
  const r = await start('18:40', { [INST]: [bad, bad, bad] });
  assert.deepEqual(r.repos, []);
  assert.match(r.error, /法人籌碼 今天已失敗 3 次/);
});

test('19:30 法人還沒好，AI 報表不再等', async () => {
  const runs = { [INST]: [run(null)], [WARRANT]: [run('success', '19:03')] };
  assert.deepEqual((await start('19:20', runs)).repos, []);
  assert.deepEqual((await start('19:30', runs)).repos, [AI]);
});

test('19:00 啟動鉅額權證；全部完成後不再動作', async () => {
  const runs = { [INST]: [run('success', '18:15')], [AI]: [run('success', '18:35')] };
  assert.deepEqual((await start('18:50', runs)).repos, []);
  assert.deepEqual((await start('19:00', runs)).repos, [WARRANT]);
  runs[WARRANT] = [run('success', '19:03')];
  assert.deepEqual((await start('20:50', runs)).repos, []);
});

test('查不到狀態就不啟動，其他專案照常，並回報錯誤', async () => {
  const r = await start('19:00', { [AI]: [run('success', '18:35')] }, [INST]);
  assert.deepEqual(r.repos, [WARRANT]);
  assert.match(r.error, /法人籌碼 查詢失敗/);
});

test('沒有金鑰會回報錯誤', async () => {
  await assert.rejects(tick(undefined, tw('18:00')), /GITHUB_TOKEN/);
});
