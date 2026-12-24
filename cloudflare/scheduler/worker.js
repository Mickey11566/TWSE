// 準時觸發每日更新（GitHub 自己的排程常延遲或漏跑）。
// 每 10 分鐘檢查一次：時間到了還沒跑就啟動，失敗就重試，已完成就不動作。
// 需要 secret：GITHUB_TOKEN（只給下面三個專案的 Actions 讀寫權限）

const OWNER = 'Mickey11566';
const MAX_ATTEMPTS = 3; // 每天每個更新最多跑幾次
const EVENING = '17:00'; // 只看這之後的執行紀錄，白天手動跑的不算
const PUBLISH_WAIT = 3 * 60_000; // 前一個更新完成後，等 GitHub Pages 發布

// 時間都是台灣時間
export const JOBS = [
  { name: '法人籌碼', repo: 'tw-institutional-stocker', file: 'update.yml', at: '18:00' },
  {
    name: 'AI 報表',
    repo: 'wocker',
    file: 'update_ai_report.yml',
    at: '18:10',
    inputs: { scheduled: 'true' }, // 休市日跳過、當天做過就跳過
    after: '法人籌碼', // 等法人更新完，報表才會用到當天籌碼
    waitUntil: '19:30', // 法人一直沒好，超過這時間就不等了
  },
  {
    name: '鉅額權證',
    repo: 'tw-block-warrant',
    file: 'update.yml',
    at: '19:00',
    inputs: { scheduled: 'true' },
  },
  // 上面抓到的法人資料是初版：買賣超約 19:30～19:45 才補上鉅額交易，所以再抓一次。
  // 外資持股官方寫 20:00 公布，實際可能更晚，法人專案會自己等，最多約 105 分鐘；還沒有就失敗，下一輪再試。
  // 時間表：https://www.twse.com.tw/zh/report-index.html
  {
    name: '法人最終版',
    repo: 'tw-institutional-stocker',
    file: 'update.yml',
    at: '20:10',
    since: '20:05', // 18:00 那次不算
    inputs: { final: 'true' },
  },
  {
    name: '鉅額權證最終版',
    repo: 'tw-block-warrant',
    file: 'update.yml',
    at: '20:10',
    since: '20:05',
    inputs: { scheduled: 'true', final: 'true' },
  },
  // 上櫃的外資持股 17:40 先公布一版，22:00 再更新一次（2026/12/24 有 235 檔的數字變了、多 3 檔）
  {
    name: '上櫃外資最終版',
    repo: 'tw-institutional-stocker',
    file: 'update.yml',
    at: '22:10',
    since: '22:05', // 20:10 那次不算
    inputs: { final: 'true' },
  },
];

/** 今天台灣時間 hh:mm 對應的毫秒數 */
export function twTime(now, hhmm) {
  const day = new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
  return Date.parse(`${day}T${hhmm}:00+08:00`);
}

/** 依今天的執行紀錄（新到舊）判斷目前狀態 */
export function stateOf(runs) {
  if (runs.some((r) => r.status !== 'completed')) return 'running';
  if (runs.some((r) => r.conclusion === 'success')) return 'done';
  return runs.length >= MAX_ATTEMPTS ? 'gave-up' : 'todo';
}

/** 這個更新現在該不該啟動 */
export function shouldStart(job, runsByName, now) {
  if (now < twTime(now, job.at)) return false;
  if (stateOf(runsByName[job.name]) !== 'todo') return false;
  if (!job.after || now >= twTime(now, job.waitUntil)) return true;

  // 前一個更新查詢失敗時也先等，等到 waitUntil 為止
  const ok = (runsByName[job.after] ?? []).find((r) => r.conclusion === 'success');
  return !!ok && now - Date.parse(ok.updated_at) >= PUBLISH_WAIT;
}

async function github(token, path, body) {
  const res = await fetch(`https://api.github.com/repos/${OWNER}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'twse-scheduler',
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`GitHub ${res.status} ${path}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

/** 今天傍晚之後的執行紀錄；晚上補抓的只看補抓時間之後的 */
async function todayRuns(token, job, now) {
  const since = new Date(twTime(now, job.since ?? EVENING)).toISOString().slice(0, 19) + 'Z';
  const query = `created=${encodeURIComponent('>=' + since)}&per_page=20`;
  const data = await github(token, `${job.repo}/actions/workflows/${job.file}/runs?${query}`);
  return data.workflow_runs;
}

export async function tick(token, now) {
  if (!token) throw new Error('尚未設定 GITHUB_TOKEN');

  const errors = [];
  const runsByName = {};
  await Promise.all(
    JOBS.map(async (job) => {
      try {
        runsByName[job.name] = await todayRuns(token, job, now);
      } catch (e) {
        errors.push(`${job.name} 查詢失敗：${e.message}`);
      }
    }),
  );

  for (const job of JOBS) {
    const runs = runsByName[job.name];
    if (!runs) continue; // 查不到狀態就不啟動，避免重複跑
    if (stateOf(runs) === 'gave-up') errors.push(`${job.name} 今天已失敗 ${runs.length} 次`);
    if (!shouldStart(job, runsByName, now)) continue;
    try {
      const body = { ref: 'main', ...(job.inputs && { inputs: job.inputs }) };
      await github(token, `${job.repo}/actions/workflows/${job.file}/dispatches`, body);
      console.log(`已啟動 ${job.name}`);
    } catch (e) {
      errors.push(`${job.name} 啟動失敗：${e.message}`);
    }
  }

  // 拋出錯誤，Cloudflare 的執行紀錄才會顯示失敗
  if (errors.length) throw new Error(errors.join('；'));
}

export default {
  async scheduled(event, env) {
    await tick(env.GITHUB_TOKEN, event.scheduledTime);
  },
};
