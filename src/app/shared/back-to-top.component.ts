import { Component, HostListener, signal, ChangeDetectionStrategy } from '@angular/core';

/** 頁面往下捲一段後，右下角出現「回到最上面」 */
@Component({
  selector: 'app-back-to-top',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @if (visible()) {
      <button
        (click)="scrollToTop()"
        class="fixed right-4 bottom-4 z-20 rounded-md border border-[#e0d4d2] bg-white px-3 py-2 text-xs font-semibold text-[#4a1c1c] shadow-md hover:border-[#4a1c1c]"
      >↑ 回到最上面</button>
    }
  `,
})
export class BackToTopComponent {
  readonly visible = signal(false);

  @HostListener('window:scroll')
  onScroll(): void {
    this.visible.set(window.scrollY > 800);
  }

  scrollToTop(): void {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}
