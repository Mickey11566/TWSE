import { Routes } from '@angular/router';
import { ScreenerComponent } from './pages/screener/screener.component';

export const routes: Routes = [
  { path: '', pathMatch: 'full', title: '台股雷達', component: ScreenerComponent },
  {
    path: 'quant',
    title: 'AI 量化策略',
    loadComponent: () =>
      import('./pages/quant/quant.component').then((m) => m.QuantComponent),
  },
  { path: '**', redirectTo: '' },
];
