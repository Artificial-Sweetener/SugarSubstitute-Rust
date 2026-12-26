//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026  Artificial Sweetener and contributors
//
//    This program is free software: you can redistribute it and/or modify
//    it under the terms of the GNU Affero General Public License as published by
//    the Free Software Foundation, either version 3 of the License, or
//    (at your option) any later version.
//
//    This program is distributed in the hope that it will be useful,
//    but WITHOUT ANY WARRANTY; without even the implied warranty of
//    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
//    GNU Affero General Public License for more details.
//
//    You should have received a copy of the GNU Affero General Public License
//    along with this program.  If not, see <https://www.gnu.org/licenses/>.
/** Where a focused control sat along the row's content, which scrolling the row does not change. */
interface HeldControl {
  readonly control: Element;
  readonly start: number;
  readonly end: number;
}

/** How much further a layout may clip a control before the row scrolls for it. */
const EDGE_TOLERANCE = 1;

/** Preserve preferred widget widths when minimum field widths cannot avoid scrolling. */
export class OverrideToolbarFieldLayout {
  #held: HeldControl | undefined;

  /** Bind measurement to the existing mounted fields without creating alternate controls. */
  constructor(private readonly fields: HTMLElement) {
    // Focus arrives between two layouts; the next one needs where the control sat before it.
    fields.addEventListener('focusin', () => this.#hold());
  }

  /**
   * Probe settled field widths without losing the native scroll position to temporary shrinking.
   *
   * A field being edited can outgrow the shrunk row, as an edited Seed does on newer frontends,
   * and the row then returns every field to its preferred width and scrolls. A field holding
   * focus that this pushes wholly out of the row is brought back, so an edit never disappears
   * from under the person; a field still partly in view keeps the position the person chose.
   * A committed edit can also widen its own field, as Steps does when its release control
   * appears, and move the control holding focus past the row's edge; the row then scrolls by the
   * distance that layout clipped the control, and no further.
   */
  reconcile(): void {
    const held = this.#held;
    this.#held = undefined;
    if (this.fields.hidden || this.fields.clientWidth <= 0) return;
    const scrollLeft = this.fields.scrollLeft;
    this.fields.removeAttribute('data-sc-override-overflow');
    if (this.fields.closest('[data-presentation="plugin"]')) return;
    const overflowing = this.fields.scrollWidth > this.fields.clientWidth + 1;
    if (overflowing) this.fields.setAttribute('data-sc-override-overflow', '');
    this.fields.scrollLeft = scrollLeft;
    if (overflowing) this.#revealFocusedField(held);
    this.#hold();
  }

  /** Scroll the row, and only the row, until what holds focus is back where a layout left it. */
  #revealFocusedField(held: HeldControl | undefined): void {
    const control = this.#focusedControl();
    const field = control && [...this.fields.children].find((child) => child.contains(control));
    if (!control || !field) return;
    const row = this.fields.getBoundingClientRect();
    const bounds = field.getBoundingClientRect();
    if (bounds.right <= row.left) this.fields.scrollLeft -= row.left - bounds.left;
    else if (bounds.left >= row.right)
      this.fields.scrollLeft += Math.min(bounds.right - row.right, bounds.left - row.left);
    else if (held?.control === control) this.#returnControl(held, row);
  }

  /**
   * Scroll the row until a layout has clipped the control no further than it was clipped before.
   * The edge the person left past the row stays past it by the same amount, and scrolling for one
   * edge never clips the other one further.
   */
  #returnControl(held: HeldControl, row: DOMRect): void {
    const bounds = held.control.getBoundingClientRect();
    if (bounds.width <= 0) return;
    const scrolled = this.fields.scrollLeft;
    const before = {
      left: Math.max(0, scrolled - held.start),
      right: Math.max(0, held.end - scrolled - row.width),
    };
    // Positive where the layout clipped an edge further; negative is the room left on that side.
    const left = row.left - bounds.left - before.left;
    const right = bounds.right - row.right - before.right;
    if (right > EDGE_TOLERANCE) this.fields.scrollLeft += Math.min(right, Math.max(0, -left));
    else if (left > EDGE_TOLERANCE) this.fields.scrollLeft -= Math.min(left, Math.max(0, -right));
  }

  /** Record where the control holding focus sits in the row's content after this layout. */
  #hold(): void {
    const control = this.#focusedControl();
    if (!control) {
      this.#held = undefined;
      return;
    }
    const start =
      control.getBoundingClientRect().left -
      this.fields.getBoundingClientRect().left +
      this.fields.scrollLeft;
    this.#held = { control, start, end: start + control.getBoundingClientRect().width };
  }

  #focusedControl(): Element | undefined {
    const focused = this.fields.ownerDocument.activeElement;
    return focused && focused !== this.fields && this.fields.contains(focused)
      ? focused
      : undefined;
  }
}
