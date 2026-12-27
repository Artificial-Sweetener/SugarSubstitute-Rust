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
/** Select bounded numeric presentation without changing native value or seed policies. */
/** State on each styled card whether it holds field rows, its own or those of a card nested in it. */
const ROWS = 'data-sc-style-rows';
const CARD = '[data-sc-style-card]';
const ROW = '[data-sc-style-row]';
/** A styled card holding field rows. */
export const CARD_WITH_ROWS = `[data-sc-style-node][${ROWS}]`;
/** Settle the marks of the cards around changed rows, so no style has to look inside a card. */
export class NativeCardRows {
    #changed = new Set();
    #marked = new Set();
    /** Note a card or a mounted field whose rows were just identified. */
    changed(root) {
        this.#changed.add(root);
    }
    /** Mark every card around the changed rows once all of a batch's rows are identified. */
    settle() {
        const cards = new Set();
        for (const root of this.#changed) {
            let card = root.closest(CARD);
            while (card && !cards.has(card)) {
                cards.add(card);
                card = card.parentElement?.closest(CARD) ?? null;
            }
        }
        this.#changed.clear();
        for (const card of cards)
            if (card.querySelector(ROW)) {
                this.#marked.add(card);
                if (!card.hasAttribute(ROWS))
                    card.setAttribute(ROWS, '');
            }
            else
                this.#release(card);
        for (const card of this.#marked)
            if (!card.isConnected)
                this.#release(card);
    }
    /** Release every mark when themed presentation ends. */
    clear() {
        this.#changed.clear();
        for (const card of this.#marked)
            this.#release(card);
    }
    #release(card) {
        this.#marked.delete(card);
        card.removeAttribute(ROWS);
    }
}
