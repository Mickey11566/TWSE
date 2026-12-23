import { Component, input, OnInit, signal, ChangeDetectionStrategy } from '@angular/core';

/** 可收合的卡片，預設展開；收合後會記住，下次打開維持一樣 */
@Component({
  selector: 'app-collapsible',
  standalone: true,
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <details
      [open]="open()"
      (toggle)="remember($event)"
      class="rounded-xl border border-[#e8dedd] bg-white p-4.5 shadow-xs"
    >
      <summary class="text-sm font-bold text-[#4a1c1c] hover:opacity-70">
        {{ title() }}
        @if (note()) { <span class="ml-1 text-xs font-normal text-muted">{{ note() }}</span> }
      </summary>
      <ng-content />
    </details>
  `,
})
export class CollapsibleComponent implements OnInit {
  title = input.required<string>();
  note = input('');
  /** 記住開合狀態用的名稱，每張卡片不能重複 */
  key = input.required<string>();

  open = signal(true);

  ngOnInit(): void {
    this.open.set(localStorage.getItem(this.storageKey) !== '0');
  }

  remember(event: Event): void {
    const open = (event.target as HTMLDetailsElement).open;
    if (open === this.open()) return;
    this.open.set(open);
    try {
      localStorage.setItem(this.storageKey, open ? '1' : '0');
    } catch {}
  }

  private get storageKey(): string {
    return `stockie_card_${this.key()}`;
  }
}
