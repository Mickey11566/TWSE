import { Routes } from '@angular/router';
import { ScreenerComponent } from './pages/screener/screener.component';

export const routes: Routes = [
  { path: '', pathMatch: 'full', title: '台股雷達', component: ScreenerComponent },
  {
    path: 'plan',
    title: '操作單',
    loadComponent: () => import('./pages/plan/plan.component').then((m) => m.PlanComponent),
  },
  {
    path: 'checkup',
    title: '持股健檢',
    loadComponent: () => import('./pages/checkup/checkup.component').then((m) => m.CheckupComponent),
  },
  { path: 'quant', pathMatch: 'full', redirectTo: 'quant/overview' },
  {
    path: 'quant/:report',
    title: 'AI 量化策略',
    loadComponent: () =>
      import('./pages/quant/quant.component').then((m) => m.QuantComponent),
  },
  {
    path: 'block-warrant',
    title: '鉅額權證',
    loadComponent: () =>
      import('./pages/block-warrant/block-warrant.component').then((m) => m.BlockWarrantComponent),
  },
  { path: '**', redirectTo: '' },
];
