import { Component, ChangeDetectionStrategy } from '@angular/core';

/** 用 SURGE PRO 的規則試算 2008～2026 年：2026/12/26 算的固定數字，不會每天更新，算法寫在 README */
const ROWS = [
  { name: '每年重挑當時成交額大的股票', annual: '+2.3%', drawdown: '-70%', isMain: true },
  { name: '用它現在的名單（2026 年才挑的）', annual: '+9.5%', drawdown: '-42%', isMain: false },
  { name: '同期 0050', annual: '+13.1%', drawdown: '-52%', isMain: false },
];

/** SURGE PRO 頁最上面的提醒：報表的年化只算 2019 年以後，拿來估計以後會太高 */
@Component({
  selector: 'app-long-term-note',
  standalone: true,
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <section class="rounded-xl border border-amber-300 bg-white p-4.5 shadow-xs">
      <h2 class="text-base font-bold text-[#4a1c1c]">長期成績：2008～2026 年，年化輸給 0050</h2>
      <p class="mt-1.5 text-sm leading-relaxed text-body">
        <b>要估計以後，請看這張表，不要看下面的年化。</b>下面的數字特別高，因為只算 2019 年以後，可以買的股票又是 2026 年才挑的，等於事先知道哪些會漲；也沒有算滑價。
      </p>
      <table class="mt-3 w-full max-w-xl text-sm">
        <thead class="text-xs text-muted">
          <tr class="border-b border-[#e8dedd]">
            <th class="py-1.5 pr-2 text-left font-semibold">同樣的規則，算進滑價</th>
            <th class="whitespace-nowrap px-2 text-right font-semibold">年化報酬</th>
            <th class="whitespace-nowrap pl-2 text-right font-semibold">最大回撤</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows; track row.name) {
            <tr class="border-b border-[#f2e9e8]" [class.font-bold]="row.isMain">
              <td class="py-2 pr-2">{{ row.name }}</td>
              <td class="whitespace-nowrap px-2 text-right font-mono">{{ row.annual }}</td>
              <td class="whitespace-nowrap pl-2 text-right font-mono">{{ row.drawdown }}</td>
            </tr>
          }
        </tbody>
      </table>
      <p class="mt-2 text-xs leading-relaxed text-muted">
        2026/12/26 試算，不會每天更新。上市股票用證交所公布的股價，含後來下市的；上櫃用 Yahoo 的股價。每次隨機漏掉 15% 的買進訊號，跑 20 次取中間值。
      </p>
    </section>
  `,
})
export class LongTermNoteComponent {
  readonly rows = ROWS;
}
