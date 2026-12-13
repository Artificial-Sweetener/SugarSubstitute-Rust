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
/** Own the pixels exposed through a single native canvas attachment. */
import { canvasImageHandoff } from '../domain/CanvasImageHandoff.js';
import { nativeCanvasPendingStatus, nativeCanvasSettledStatus, } from './NativeCanvasStatus.js';
import { nativeMaterialRetention } from './NativeCanvasMaterial.js';
/**
 * Keep the committed output independent of a newer request and its camera reply.
 * Input, overview and live previews have independent presentation identities.
 */
export class NativeCanvasVisibility {
    options;
    #visible = false;
    #presented = null;
    /** Publish changes only to this attachment. */
    constructor(options) {
        this.options = options;
    }
    /** Report whether the page exposes the host's composition surface. */
    get visible() {
        return this.#visible;
    }
    /** Retain an acknowledged final only across eligible image replacements. */
    replacing(desired) {
        return (canvasImageHandoff(this.#presented, desired?.item ? desired.content : null) === 'retained');
    }
    /** Qualify an already displayed image or preview against its next allocation. */
    retention(binding, previous, desired, observing) {
        return nativeMaterialRetention({
            binding,
            previousContent: previous?.content,
            desired,
            observing,
            shown: this.visible,
        });
    }
    /** Leave the existing frame in place for a visible selection while reporting new work. */
    pending(desired, material, connected) {
        if (material.resized)
            return;
        if (!material.retainPixels && !(desired.presentable && this.replacing(desired)))
            this.hide();
        this.options.status(nativeCanvasPendingStatus(desired, connected, () => !!this.options.surfacePending?.()));
    }
    /** Only a displayed final owns an identity that can bridge a later replacement. */
    settle(desired, preview, selectionRevision) {
        this.present(preview?.displayed ? null : desired);
        this.options.status(nativeCanvasSettledStatus(desired, preview, selectionRevision));
    }
    /** Honor host display observations, clearing identity when a preview takes over. */
    observed(binding, desired, type) {
        if (binding.committed && desired?.geometry?.visible && type !== 'empty')
            this.present(type === 'final' ? desired : null);
        else
            this.hide();
        this.options.status({ state: type === 'empty' ? 'empty' : 'ready', message: '' });
    }
    /** Publish an acknowledged frame without waiting for a camera read. */
    present(desired) {
        this.#presented = desired?.item ? desired.content : null;
        this.#set(true);
    }
    /** Drop all displayed identity on withdrawal, including connection retirement. */
    hide() {
        this.#presented = null;
        this.#set(false);
    }
    /** Recompute page material only at an actual visibility change. */
    #set(visible) {
        if (visible === this.#visible)
            return;
        this.#visible = visible;
        this.options.visible(visible);
        this.options.backdropChanged?.();
    }
}
