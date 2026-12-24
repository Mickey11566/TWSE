// 執行：node --test cloudflare/scheduler/worker.test.mjs（假的 GitHub，不會真的觸發）
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { JOBS, tick } from './worker.js';

const tw = (hhmm) => Date.parse(`2026-12-23T${hhmm}:00+08:00`);
const [INST, AI, WARRANT] = JOBS.map((j) => j.repo);
const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));

/** end：幾點跑完；沒寫就當作剛剛才跑 */
const run = (conclusion, end) => ({
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
  created_at: end && new Date(tw(end) - 5 * 60_000).toISOString(),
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
    const since = Date.parse(decodeURIComponent(url).match(/created=>=([^&]+)/)[1]);
    return Response.json({ workflow_runs: (runs[repo] ?? []).filter((r) => !r.created_at || Date.parse(r.created_at) >= since) });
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

test('19:00 啟動鉅額權證；完成後到補抓前不再動作', async () => {
  const runs = { [INST]: [run('success', '18:15')], [AI]: [run('success', '18:35')] };
  assert.deepEqual((await start('18:50', runs)).repos, []);
  assert.deepEqual((await start('19:00', runs)).repos, [WARRANT]);
  runs[WARRANT] = [run('success', '19:05')];
  assert.deepEqual((await start('20:00', runs)).repos, []);
});

test('20:10 法人和鉅額權證各補抓一次最終版；傍晚成功的不算', async () => {
  const runs = { [INST]: [run('success', '18:15')], [AI]: [run('success', '18:35')], [WARRANT]: [run('success', '19:05')] };
  const r = await start('20:10', runs);
  assert.deepEqual(r.started, [
    { repo: INST, body: { ref: 'main', inputs: { final: 'true' } } },
    { repo: WARRANT, body: { ref: 'main', inputs: { scheduled: 'true', final: 'true' } } },
  ]);
  runs[INST].unshift(run('success', '20:16'));
  runs[WARRANT].unshift(run('success', '20:13'));
  assert.deepEqual(await start('20:20', runs).then((x) => [x.repos, x.error]), [[], undefined]);
});

test('22:10 等上櫃外資持股更新後，法人再抓一次；20:10 成功的不算', async () => {
  const runs = { [INST]: [run('success', '21:06')], [AI]: [run('success', '18:35')], [WARRANT]: [run('success', '20:13')] };
  assert.deepEqual((await start('22:00', runs)).repos, []);
  assert.deepEqual((await start('22:10', runs)).started, [{ repo: INST, body: { ref: 'main', inputs: { final: 'true' } } }]);
  runs[INST].unshift(run('success', '22:16'));
  assert.deepEqual(await start('22:20', runs).then((x) => [x.repos, x.error]), [[], undefined]);
});

test('補抓到的還是初版（失敗）就再試，滿 3 次停止並回報', async () => {
  const early = [run('success', '18:15')];
  const runs = { [INST]: early, [AI]: [run('success', '18:35')], [WARRANT]: [run('success', '20:13'), run('success', '19:05')] };
  runs[INST] = [run('failure', '20:15'), ...early];
  assert.deepEqual((await start('20:20', runs)).repos, [INST]);
  runs[INST] = [run('failure', '20:35'), run('failure', '20:25'), run('failure', '20:15'), ...early];
  const r = await start('20:40', runs);
  assert.deepEqual(r.repos, []);
  assert.match(r.error, /^法人最終版 今天已失敗 3 次$/);
});

test('查不到狀態就不啟動，其他專案照常，並回報錯誤', async () => {
  const r = await start('19:00', { [AI]: [run('success', '18:35')] }, [INST]);
  assert.deepEqual(r.repos, [WARRANT]);
  assert.match(r.error, /法人籌碼 查詢失敗/);
});

test('沒有金鑰會回報錯誤', async () => {
  await assert.rejects(tick(undefined, tw('18:00')), /GITHUB_TOKEN/);
});
