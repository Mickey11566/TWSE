import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { apiProxyInterceptor } from './@service/api-proxy.interceptor';
import { provideRouter, RouteReuseStrategy, withHashLocation } from '@angular/router';

import { KeepScreenerStrategy } from './keep-screener.strategy';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    // 用 # 網址：WordPress 靜態目錄重新整理不會 404，也不會撞到 /quant/ 報表資料夾
    provideRouter(routes, withHashLocation()),
    { provide: RouteReuseStrategy, useClass: KeepScreenerStrategy },
    provideHttpClient(withInterceptors([apiProxyInterceptor])),
  ]
};
