import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TableScrollComponent } from './table-scroll.component';

@Component({ standalone: true, imports: [TableScrollComponent], template: '<div [style.width.px]="width"><app-table-scroll [columns]="columns"><table style="width: 500px"><tr><td>1</td></tr></table></app-table-scroll></div>' })
class HostComponent {
  width = 300;
  columns: string[] = [];
}

describe('TableScrollComponent', () => {
  /** ResizeObserver 要等畫面真的排好才會通知 */
  async function render(width: number, columns: string[]): Promise<string> {
    const fixture = TestBed.createComponent(HostComponent);
    Object.assign(fixture.componentInstance, { width, columns });
    document.body.append(fixture.nativeElement);
    fixture.detectChanges();
    await new Promise((done) => setTimeout(done, 100));
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent.trim();
    fixture.destroy();
    return text;
  }

  it('表格比畫面寬才提醒可以左右滑，並說右邊還有什麼', async () => {
    expect(await render(300, ['停利', '停損'])).toContain('左右滑動表格 →　右邊還有：停利、停損');
    expect(await render(300, [])).toContain('← 左右滑動表格 →');
    expect(await render(800, ['停利'])).toBe('1');
  });
});
