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
/** Preserve preferred widget widths when minimum field widths cannot avoid scrolling. */
export class OverrideToolbarFieldLayout {
    fields;
    /** Bind measurement to the existing mounted fields without creating alternate controls. */
    constructor(fields) {
        this.fields = fields;
    }
    /**
     * Probe settled field widths without losing the native scroll position to temporary shrinking.
     *
     * A field being edited can outgrow the shrunk row, as an edited Seed does on newer frontends,
     * and the row then returns every field to its preferred width and scrolls. A field holding
     * focus that this pushes wholly out of the row is brought back, so an edit never disappears
     * from under the person; a field still partly in view keeps the position the person chose.
     */
    reconcile() {
        if (this.fields.hidden || this.fields.clientWidth <= 0)
            return;
        const scrollLeft = this.fields.scrollLeft;
        this.fields.removeAttribute('data-sc-override-overflow');
        if (this.fields.closest('[data-presentation="plugin"]'))
            return;
        const overflowing = this.fields.scrollWidth > this.fields.clientWidth + 1;
        if (overflowing)
            this.fields.setAttribute('data-sc-override-overflow', '');
        this.fields.scrollLeft = scrollLeft;
        if (overflowing)
            this.#revealFocusedField();
    }
    /** Scroll the row, and only the row, until a focused field outside it is inside it. */
    #revealFocusedField() {
        const focused = this.fields.ownerDocument.activeElement;
        const field = focused && this.fields.contains(focused)
            ? [...this.fields.children].find((child) => child.contains(focused))
            : undefined;
        if (!field)
            return;
        const row = this.fields.getBoundingClientRect();
        const bounds = field.getBoundingClientRect();
        if (bounds.right <= row.left)
            this.fields.scrollLeft -= row.left - bounds.left;
        else if (bounds.left >= row.right)
            this.fields.scrollLeft += Math.min(bounds.right - row.right, bounds.left - row.left);
    }
}
