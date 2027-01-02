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
/** Set on a field's layout while an owned caption stands beside its value. */
const CAPTIONED = 'data-sc-field-captioned';
/** A field laid out with an owned caption beside its value. */
export const CAPTIONED_FIELD = `[data-sc-style-layout][${CAPTIONED}]`;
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
    #captioned = new Map();
    #columns = new Map();
    #changed = new Set();
    /** Measure captions with the given text measure, the caption's own font by default. */
    constructor(textWidth = captionTextWidth()) {
        this.textWidth = textWidth;
    }
    /** Add, follow and remove owned captions for the inline labels currently inside one root. */
    reconcile(root) {
        const current = new Set();
        for (const label of root.querySelectorAll(INLINE_LABEL)) {
            if (!captionedFrom(root, label))
                continue;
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
            // Vue's tooltip fragment starts with text anchors before the field. A caption inside
            // those anchors would become the fragment's first element on the next redraw.
            const previous = value.previousElementSibling;
            if (previous !== caption)
                layout.insertBefore(caption, previous?.nextSibling ?? layout.firstChild);
            this.#markCaptioned(caption, layout);
        }
        for (const [label, caption] of this.#captions) {
            if (current.has(label) || (label.isConnected && !root.contains(label)))
                continue;
            this.#remove(caption);
            this.#captions.delete(label);
        }
        this.#changed.add(root);
    }
    /** Return the fields inside one root to Comfy's own label. */
    release(root) {
        for (const [label, caption] of this.#captions) {
            if (label.isConnected && !root.contains(label))
                continue;
            this.#remove(caption);
            this.#captions.delete(label);
        }
        this.#changed.add(root);
    }
    /**
     * Line up the values of the cards changed since the last call. Every card of a batch has its
     * captions by then, so measuring them settles the page's styles once instead of once per card.
     */
    settle() {
        if (this.#changed.size)
            this.#alignColumns([...this.#changed]);
        this.#changed.clear();
    }
    /** Remove every owned caption, returning the field to Comfy's own label. */
    clear() {
        for (const caption of this.#captions.values())
            this.#remove(caption);
        this.#captions.clear();
        this.#changed.clear();
        for (const fields of this.#columns.keys())
            fields.style.removeProperty(CAPTION_WIDTH);
        this.#columns.clear();
    }
    /** State on the field itself that it is captioned, so no style has to look inside it. */
    #markCaptioned(caption, layout) {
        const previous = this.#captioned.get(caption);
        if (previous === layout)
            return;
        if (layout) {
            this.#captioned.set(caption, layout);
            layout.setAttribute(CAPTIONED, '');
        }
        else
            this.#captioned.delete(caption);
        // Comfy may replace a field's label, whose new caption already stands in the same field.
        if (previous && ![...this.#captioned.values()].includes(previous))
            previous.removeAttribute(CAPTIONED);
    }
    /** Remove one owned caption and the mark on the field it captioned. */
    #remove(caption) {
        this.#markCaptioned(caption, null);
        caption.remove();
    }
    /**
     * Share one caption column across each card's fields, as wide as its widest caption, so values
     * line up the way a card's field grid aligns them.
     */
    #alignColumns(roots) {
        const widths = new Map();
        for (const caption of this.#captions.values()) {
            const fields = caption.isConnected ? caption.closest(FIELDS) : null;
            if (!fields || !roots.some((root) => root.contains(fields) || fields.contains(root)))
                continue;
            const width = this.textWidth(caption);
            widths.set(fields, Math.max(widths.get(fields) ?? MINIMUM_CAPTION_WIDTH, width));
        }
        for (const [fields, previous] of this.#columns) {
            if (widths.has(fields))
                continue;
            if (fields.isConnected && !roots.some((root) => root.contains(fields)))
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
/**
 * Whether one root captions a label. A control mounted inside a card's field is styled as its own
 * root and captions itself.
 */
function captionedFrom(root, label) {
    const mounted = label.closest('.sugarcubes-native-widget');
    return !mounted || mounted === root || !root.contains(mounted);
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
