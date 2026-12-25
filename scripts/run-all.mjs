/**
 * 對每一項做同樣的事，同時最多 workers 個；失敗的隔一下再試，最後回傳還是失敗的
 * @param waits 每次重試前等多久（毫秒）
 * @returns [{ item, error }]
 */
export async function runAll(items, job, { workers = 5, waits = [5000, 15_000] } = {}) {
  const round = async (list) => {
    const failed = [];
    let next = 0;
    const worker = async () => {
      while (next < list.length) {
        const item = list[next++];
        await job(item).catch((error) => failed.push({ item, error }));
      }
    };
    await Promise.all(Array.from({ length: workers }, worker));
    return failed;
  };

  let failed = await round(items);
  for (const wait of waits) {
    if (!failed.length) break;
    await new Promise((resolve) => setTimeout(resolve, wait));
    failed = await round(failed.map(({ item }) => item));
  }
  return failed;
}
