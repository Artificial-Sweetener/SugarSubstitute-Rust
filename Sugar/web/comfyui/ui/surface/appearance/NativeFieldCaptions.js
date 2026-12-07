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
/** Caption fields whose label Comfy renders inside the value's own frame. */
const INLINE_LABEL = '[data-sc-style-inline-label]';
const FIELDS = '[data-sc-style-fields]';
const CAPTION_WIDTH = '--sc-field-caption-width';
/** The narrowest caption column Comfy gives a card's field labels. */
const MINIMUM_CAPTION_WIDTH = 80;
/**
 * Give each themed field a caption beside its value, as themes lay fields out, while Comfy keeps
 * its own label. The caption follows the native label's text and target.
 */
export class NativeFieldCaptions {
    textWidth;
    #captions = new Map();
    #columns = new Map();
    /** Measure captions with the given text measure, the caption's own font by default. */
    constructor(textWidth = captionTextWidth()) {
        this.textWidth = textWidth;
    }
    /** Add, follow and remove owned captions for the inline labels currently inside one root. */
    reconcile(root) {
        const current = new Set();
        for (const label of root.querySelectorAll(INLINE_LABEL)) {
            const layout = label.closest('[data-sc-style-layout]');
            const value = layout
                ? Array.from(layout.children).find((child) => child instanceof HTMLElement &&
                    child.hasAttribute('data-sc-style-value') &&
                    child.contains(label))
                : undefined;
            if (!layout || !value)
                continue;
            current.add(label);
            const caption = this.#captions.get(label) ?? createCaption();
            this.#captions.set(label, caption);
            const text = label.textContent ?? '';
            if (caption.textContent !== text)
                caption.textContent = text;
            const target = label.getAttribute('for');
            if (target === null)
                caption.removeAttribute('for');
            else if (caption.getAttribute('for') !== target)
                caption.setAttribute('for', target);
            if (caption.parentElement !== layout || caption.nextElementSibling !== value)
                layout.insertBefore(caption, value);
        }
        for (const [label, caption] of this.#captions) {
            if (current.has(label) || (label.isConnected && !root.contains(label)))
                continue;
            caption.remove();
            this.#captions.delete(label);
        }
        this.#alignColumns(root);
    }
    /** Return the fields inside one root to Comfy's own label. */
    release(root) {
        for (const [label, caption] of this.#captions) {
            if (label.isConnected && !root.contains(label))
                continue;
            caption.remove();
            this.#captions.delete(label);
        }
        this.#alignColumns(root);
    }
    /** Remove every owned caption, returning the field to Comfy's own label. */
    clear() {
        for (const caption of this.#captions.values())
            caption.remove();
        this.#captions.clear();
        for (const fields of this.#columns.keys())
            fields.style.removeProperty(CAPTION_WIDTH);
        this.#columns.clear();
    }
    /**
     * Share one caption column across a card's fields, as wide as its widest caption, so values
     * line up the way a card's field grid aligns them.
     */
    #alignColumns(root) {
        const widths = new Map();
        for (const caption of this.#captions.values()) {
            const fields = caption.isConnected ? caption.closest(FIELDS) : null;
            if (!fields || !(root.contains(fields) || fields.contains(root)))
                continue;
            const width = this.textWidth(caption);
            widths.set(fields, Math.max(widths.get(fields) ?? MINIMUM_CAPTION_WIDTH, width));
        }
        for (const [fields, previous] of this.#columns) {
            if (widths.has(fields) || (fields.isConnected && !root.contains(fields)))
                continue;
            if (fields.style.getPropertyValue(CAPTION_WIDTH) === previous)
                fields.style.removeProperty(CAPTION_WIDTH);
            this.#columns.delete(fields);
        }
        for (const [fields, width] of widths) {
            const column = `${Math.ceil(width)}px`;
            if (this.#columns.get(fields) === column)
                continue;
            fields.style.setProperty(CAPTION_WIDTH, column);
            this.#columns.set(fields, column);
        }
    }
}
/** Measure a caption's text in its own font, independent of canvas zoom and column width. */
function captionTextWidth() {
    let context;
    return (caption) => {
        context ??= document.createElement('canvas').getContext('2d');
        if (!context)
            return MINIMUM_CAPTION_WIDTH;
        const style = getComputedStyle(caption);
        context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        return context.measureText(caption.textContent ?? '').width;
    };
}
/** Create the owned caption element themes lay out beside a field's value. */
function createCaption() {
    const caption = document.createElement('label');
    caption.setAttribute('data-sc-field-caption', '');
    caption.setAttribute('data-sc-style-caption', '');
    return caption;
}
