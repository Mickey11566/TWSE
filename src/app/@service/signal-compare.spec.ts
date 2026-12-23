import { parseReport } from './report-parser';
import { compareCodes, compareRow, extractAiSignals, judge } from './signal-compare';
import type { BlockSignals, Verdict } from '../models/block-warrant.model';

const REPORT = parseReport(`<div class="container"><h2>執行單</h2><table>
  <tr><th>股票代號</th><th>AI 評分</th><th>今日收盤</th><th>操作狀態</th></tr>
  <tr><td>2395</td><td>3.93</td><td>853</td><td>🟢 #2</td></tr>
  <tr><td>3044</td><td>3.25</td><td>524</td><td>🟡</td></tr>
  <tr><td>3443</td><td>3.45</td><td>6800</td><td>⚪</td></tr></table></div>`);

const records = (list: Record<string, Verdict>) => ({
  block_directions: Object.entries(list).map(([code, verdict]) => ({ code, verdict })),
});
const BLOCK = {
  primary_window: '10',
  params: { windows: ['5', '10'] },
  windows: {
    '5': records({ '2395': 'hedge_suspect' }),
    '10': records({ '2395': 'hedge_suspect', '2609': 'same_dir_buy', '1101': 'unclear' }),
  },
} as unknown as BlockSignals;

describe('三方訊號對照', () => {
  const ai = extractAiSignals(REPORT);

  it('從執行單讀出入選、候補、觀察', () => {
    expect(ai.map((s) => [s.code, s.status, s.rank])).toEqual([
      ['2395', 'pick', 2],
      ['3044', 'candidate', null],
      ['3443', 'watch', null],
    ]);
  });

  it('只收 AI 入選、候補與鉅額權證偏多的股票', () => {
    expect(compareCodes(ai, BLOCK)).toEqual(['2395', '3044', '2609']);
  });

  it('AI 入選但鉅額權證是避險換倉 → 衝突', () => {
    const row = compareRow('2395', ai, BLOCK, null);
    expect(row.verdict).toBe('conflict');
    expect(row.blockWindows).toBe(2);
    expect(row.bulls).toBe(1);
  });

  it('抓不到股價時雷達不計入多空', () => {
    expect(compareRow('2609', ai, BLOCK, { rating: null }).verdict).toBe('single');
    expect(compareRow('2609', ai, BLOCK, { rating: 'DOUBLE_GOLD' }).verdict).toBe('agree');
    expect(compareRow('2609', ai, BLOCK, { rating: 'DEATH_CROSS' }).verdict).toBe('conflict');
  });

  it('沒有偏多就不算衝突', () => {
    expect(judge(['bear', 'neutral', 'none'])).toBe('weak');
  });
});
