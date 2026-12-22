import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';

/** 最外層：只負責依網址切換畫面 */
@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet],
  template: '<router-outlet />',
})
export class AppComponent {}
