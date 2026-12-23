import { Component, input, ChangeDetectionStrategy } from '@angular/core';
import { yahooUrl } from '../@service/stock-info.service';

/** 股票名稱＋代號，點了在新分頁開 Yahoo 股市個股頁 */
@Component({
  selector: 'app-stock-link',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <a
      [href]="yahooUrl(code(), market())"
      target="_blank"
      rel="noopener"
      title="在 Yahoo 股市開啟"
      class="underline decoration-[#d9c3bf] underline-offset-4 hover:decoration-[#4a1c1c]"
    ><b class="text-sm text-[#241c1c]">{{ name() }}</b><span class="ml-1.5 font-mono text-xs text-muted">{{ code() }}</span></a>
  `,
})
export class StockLinkComponent {
  code = input.required<string>();
  name = input.required<string>();
  market = input('TWSE');

  readonly yahooUrl = yahooUrl;
}
