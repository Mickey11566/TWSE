import {
  ActivatedRouteSnapshot,
  BaseRouteReuseStrategy,
  DetachedRouteHandle,
} from '@angular/router';
import { ScreenerComponent } from './pages/screener/screener.component';

/** 切到其他畫面時保留選股畫面，避免掃描中斷、結果消失 */
export class KeepScreenerStrategy extends BaseRouteReuseStrategy {
  private screener: DetachedRouteHandle | null = null;

  override shouldDetach(route: ActivatedRouteSnapshot): boolean {
    return route.component === ScreenerComponent;
  }

  override store(_route: ActivatedRouteSnapshot, handle: DetachedRouteHandle | null): void {
    this.screener = handle;
  }

  override shouldAttach(route: ActivatedRouteSnapshot): boolean {
    return route.component === ScreenerComponent && this.screener !== null;
  }

  override retrieve(route: ActivatedRouteSnapshot): DetachedRouteHandle | null {
    return route.component === ScreenerComponent ? this.screener : null;
  }
}
