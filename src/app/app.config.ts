import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { apiProxyInterceptor } from './@service/api-proxy.interceptor';
import { provideRouter, RouteReuseStrategy, withHashLocation, withInMemoryScrolling } from '@angular/router';

import { KeepScreenerStrategy } from './keep-screener.strategy';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    // 用 # 網址：WordPress 靜態目錄重新整理不會 404，也不會撞到 /quant/ 報表資料夾
    // 換頁回到最上面，按上一頁則回到原本的位置
    provideRouter(routes, withHashLocation(), withInMemoryScrolling({ scrollPositionRestoration: 'enabled' })),
    { provide: RouteReuseStrategy, useClass: KeepScreenerStrategy },
    provideHttpClient(withXhr(), withInterceptors([apiProxyInterceptor])),
  ]
};
