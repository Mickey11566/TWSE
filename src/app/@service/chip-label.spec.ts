import { PRELIMINARY_NOTE, updateChips } from './chip-label';
import { clarifyReport } from './clarify-report';
import { cellText, parseReport } from './report-parser';
import type { ChipData } from '../models/institutional-rank.model';
import type { Report } from '../models/report.model';

const report = clarifyReport(
  parseReport(`<div class="container"><p>報表日期: 2026-12-24</p><h2>今日 AI 交易執行單</h2>
  <table><tr><th>股票代號</th><th>操作狀態</th><th>🏛️ 籌碼</th><th>📰 新聞</th></tr>
    ${['2330', '3529', '6285', '2379', '1519', '2603'].map((c) => `<tr><td>${c}</td><td>🟢 #1</td><td>🔴 大賣<br>-39.0%</td><td>⚪ 中性</td></tr>`).join('')}
  </table><h2>其他</h2><table><tr><th>股票</th></tr><tr><td>2330</td></tr></table></div>`),
);
const chips = (data: Partial<ChipData> = {}): ChipData => ({
  date: '2026-12-24',
  isPreliminary: false,
  changes: new Map([['2330', 2.94], ['3529', 0.6], ['6285', 0.5], ['2379', -0.51], ['1519', -2.1]]),
  ...data,
});
const tableOf = (r: Report) => {
  const block = r.sections[0].blocks.find((b) => b.kind === 'table');
  return block?.kind === 'table' ? block.table : null!;
};
const labels = (r: Report) => tableOf(r).rows.map((row) => cellText(row.cells[tableOf(r).head.indexOf('籌碼')]));
const texts = (r: Report) => r.sections[0].blocks.flatMap((b) => (b.kind === 'text' ? [b.runs.map((x) => x.text).join('')] : []));

describe('換成最新的籌碼標籤', () => {
  it('同一天的報表：每檔照最新的增減重貼標籤，不在榜上的寫無資料', () => {
    const updated = updateChips(report, chips());
    expect(labels(updated)).toEqual(['🟢 大買+2.9%', '🟡 小買+0.6%', '⚪ 中性+0.5%', '🟠 小賣-0.5%', '🔴 大賣-2.1%', '⚪ 無資料+0.0%']);
    expect(tableOf(updated).rows[0].cells.map(cellText)).toEqual(['2330', '未確認', '🟢 #1', '🟢 大買+2.9%']); // 其他欄不動；新聞欄已經拿掉
    expect(updated.sections[1]).toEqual(report.sections[1]);
    expect(texts(updated)).toEqual(texts(report));
  });

  it('還是初版時，在表格上面寫清楚', () => {
    expect(texts(updateChips(report, chips({ isPreliminary: true })))).toEqual([...texts(report), PRELIMINARY_NOTE]);
  });

  it('日期不同或抓不到時，維持報表原本的', () => {
    expect(updateChips(report, chips({ date: '2026-12-23' }))).toBe(report);
    expect(updateChips(report, null)).toBe(report);
  });
});
