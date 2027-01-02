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
/** Share settled disclosure geometry with surrounding presentation layout. */
export const DISCLOSURE_LAYOUT_EVENT = 'sugarcubes-disclosure-layout';
/** Sample the mount's eased height progress once per paint, regardless of neighbor count. */
export class DisclosureTimeline {
    source;
    window;
    #followers = new Set();
    #frame = null;
    constructor(source, window) {
        this.source = source;
        this.window = window;
        // Let an interrupting layout read the still-visible positions before retiring this batch.
        void Promise.allSettled([source.finished]).then(() => {
            this.#stop();
            for (const effect of this.#followers)
                effect.cancel();
            this.#followers.clear();
        });
    }
    /** Bind a placement to the height animation without starting another clock. */
    follow(element, frames) {
        // With a unit duration and linear timing, currentTime is the normalized, already eased
        // progress of the height. The compositor cannot run ahead while native layout is busy.
        const effect = element.animate(frames, { duration: 1, fill: 'both', easing: 'linear' });
        effect.pause();
        effect.currentTime = 0;
        this.#followers.add(effect);
        if (this.#frame === null)
            this.#frame = this.window.requestAnimationFrame(this.#paint);
        void Promise.allSettled([effect.finished]).then(() => {
            this.#followers.delete(effect);
            if (!this.#followers.size)
                this.#stop();
        });
        return effect;
    }
    #paint = () => {
        const progress = this.source.effect?.getComputedTiming().progress ?? 0;
        for (const effect of this.#followers)
            effect.currentTime = progress;
        this.#frame = this.#followers.size ? this.window.requestAnimationFrame(this.#paint) : null;
    };
    /** End sampling when the height settles or the final dependent effect is detached. */
    #stop() {
        if (this.#frame !== null)
            this.window.cancelAnimationFrame(this.#frame);
        this.#frame = null;
    }
}
/** Publish one destination so masonry packs once instead of chasing animated heights. */
export function publishDisclosureHeight(target, height, source) {
    if (height === null) {
        if (!target.hasAttribute('data-sc-disclosure-height'))
            return;
        delete target.dataset.scDisclosureHeight;
    }
    else
        target.dataset.scDisclosureHeight = String(height);
    const window = target.ownerDocument.defaultView;
    const detail = source && window ? new DisclosureTimeline(source, window) : null;
    target.dispatchEvent(new CustomEvent(DISCLOSURE_LAYOUT_EVENT, { bubbles: true, detail }));
}
/** Reserve the final card height while native content animates inside its clipped surface. */
export function measureDisclosureCardHeight(card) {
    let height = outerHeight(card);
    for (const target of card.querySelectorAll('[data-sc-disclosure-height]')) {
        if (target.parentElement?.closest('[data-sc-disclosure-height]'))
            continue;
        const destination = Number(target.dataset.scDisclosureHeight);
        const current = Number.parseFloat(getComputedStyle(target).height);
        if (Number.isFinite(destination) && Number.isFinite(current))
            height += destination - current;
    }
    return Math.max(0, height);
}
/** Keep subpixel geometry in CSS units independently of camera transforms and integer offsets. */
function outerHeight(element) {
    const style = getComputedStyle(element);
    const height = Number.parseFloat(style.height);
    if (!Number.isFinite(height))
        return element.offsetHeight;
    if (style.boxSizing === 'border-box')
        return height;
    return (height +
        ['padding-top', 'padding-bottom', 'border-top-width', 'border-bottom-width'].reduce((sum, name) => sum + (Number.parseFloat(style.getPropertyValue(name)) || 0), 0));
}
