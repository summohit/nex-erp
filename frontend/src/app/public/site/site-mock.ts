import { Component, Input, ChangeDetectionStrategy } from '@angular/core';
import { Mock } from './site-data';

/** A small product window drawn in HTML, so it stays sharp and editable. */
@Component({
  selector: 'site-mock',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div class="win">
    <div class="win-bar"><span class="win-dots"><i></i><i></i><i></i></span><span class="win-title">{{ mock.title }}</span></div>
    <div class="win-body">
      @switch (mock.kind) {
        @case ('table') {
          <table>
            <thead><tr>@for (c of $any(mock).cols; track $index) { <th>{{ c }}</th> }</tr></thead>
            <tbody>
              @for (r of $any(mock).rows; track $index) {
                <tr>
                  @for (cell of r; track $index; let ci = $index) {
                    <td>
                      @if (ci === $any(mock).status) { <span class="pill" [class]="'pill ' + tone(cell)">{{ cell }}</span> }
                      @else if (ci === 0) { <span class="who"><span class="av">{{ cell[0] }}</span>{{ cell }}</span> }
                      @else { {{ cell }} }
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
        }
        @case ('stats') {
          <div class="stats">
            @for (s of $any(mock).stats; track s.label) {
              <div class="stat"><span class="sv">{{ s.value }}</span><span class="sl">{{ s.label }}</span></div>
            }
          </div>
          <div class="bars">
            @for (b of $any(mock).bars; track $index; let last = $last) {
              <span class="bar" [class.hi]="last" [style.height.%]="b"></span>
            }
          </div>
        }
        @case ('steps') {
          <ol class="steps">
            @for (s of $any(mock).steps; track s.label) {
              <li [class]="s.state"><span class="dot"></span>{{ s.label }}
                @if (s.state === 'now') { <span class="pill amber">In progress</span> }
              </li>
            }
          </ol>
        }
        @case ('slip') {
          <dl class="slip">
            @for (l of $any(mock).lines; track l.label) {
              <div><dt>{{ l.label }}</dt><dd [class.neg]="l.neg">{{ l.value }}</dd></div>
            }
            <div class="total"><dt>Net pay</dt><dd>{{ $any(mock).total }}</dd></div>
          </dl>
        }
      }
    </div>
  </div>`,
  styleUrls: ['./site-common.css', './site-mock.css'],
})
export class SiteMock {
  @Input({ required: true }) mock!: Mock;

  tone(v: string): string {
    const s = v.toLowerCase();
    if (['active', 'present', 'approved'].includes(s)) return 'green';
    if (['late', 'pending', 'probation'].includes(s)) return 'amber';
    if (['notice', 'absent'].includes(s)) return 'red';
    return 'grey';
  }
}
