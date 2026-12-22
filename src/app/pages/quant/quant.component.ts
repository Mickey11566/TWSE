import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/** AI 量化策略畫面：用 iframe 顯示 public/quant 的每日報表 */
@Component({
  selector: 'app-quant',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './quant.component.html',
})
export class QuantComponent {}
