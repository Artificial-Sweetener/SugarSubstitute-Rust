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
/** Own model walls and menus that are independent of an attached workflow field. */
import { ContextMenu } from '../menus/ContextMenu.js';
import { ModelDetectorDialog } from './ModelDetectorDialog.js';
import { ModelPickerSession } from './ModelPickerSession.js';
import { ModelMenu } from './ModelMenu.js';
import { liveCatalogModels } from './LiveCatalogModels.js';
import { orderModelsByTitle } from './ModelPickerChoices.js';
import { mountModelGallery } from './vue/ModelGalleryVueRuntime.js';
import { openModelChooser } from './vue/ModelChooserVueRuntime.js';
/** Keep the chooser, inline wall and their model actions under the same menu lifetime. */
export class ModelPickerGalleries {
    options;
    appearance;
    #menu = null;
    #galleryMenu = null;
    #disposed = false;
    constructor(options, appearance) {
        this.options = options;
        this.appearance = appearance;
    }
    /**
     * Mount the picker's popup surface and wall for an owner that keeps its own candidates.
     *
     * The surface is laid out by its container and themed like every picker popup, whether or not
     * field pickers are enabled.
     */
    mountGallery(events) {
        const element = this.options.document.createElement('div');
        element.className = 'sc-model-popup sc-model-popup-inline';
        const gallery = mountModelGallery(element, {
            ...events,
            context: (item, event) => {
                const entries = this.modelMenu(item);
                if (!entries.length)
                    return;
                this.#galleryMenu ??= new ContextMenu(this.options.document);
                this.#galleryMenu.open({
                    label: 'Model actions',
                    entries,
                    anchor: { kind: 'pointer', x: event.clientX, y: event.clientY },
                });
            },
        }, this.#shown);
        this.appearance.track(element);
        return {
            element,
            update: (items, active, activeId) => gallery.update(items, active, activeId),
            neighbor: (active, key) => gallery.neighbor(active, key),
            dispose: () => {
                gallery.dispose();
                this.appearance.release(element);
                element.remove();
            },
        };
    }
    /**
     * Let a person choose one installed model of a kind from the picker popup opened at a point.
     *
     * The popup has its own search box and folders. It resolves with the chosen model, or null
     * when it is dismissed or the catalog cannot be read.
     */
    async chooseModel(kind, label, anchor, compatibility) {
        const catalog = this.options.catalog;
        const held = catalog.current() ?? (await catalog.load());
        if (this.#disposed)
            return null;
        const items = liveCatalogModels(catalog, held, (snapshot) => orderModelsByTitle(snapshot.items.filter((item) => item.kind === kind)), this.options.reportError);
        return new Promise((resolve) => {
            // A model chosen here belongs to no workflow field, so a chosen version applies nowhere.
            const session = new ModelPickerSession(this.options.document, () => null);
            const request = {
                items,
                label,
                search: catalog.search,
                anchor,
                context: this.#context(),
                ...(compatibility ? { compatibility } : {}),
                session,
                shown: this.#shown,
            };
            const chooser = openModelChooser(this.options.document, request, (item) => {
                if (chooser.popup)
                    this.appearance.release(chooser.popup);
                resolve(item);
            });
            if (chooser.popup)
                this.appearance.track(chooser.popup);
        });
    }
    /**
     * The rows about one model, for a menu SugarCubes opens outside the picker, such as a prompt's
     * LoRA banner: the same rows every model picker surface shows.
     */
    modelMenu(item) {
        if (this.#disposed)
            return [];
        // A model chosen here belongs to no workflow field, so a chosen version applies nowhere.
        this.#menu ??= new ModelMenu(this.#context(), new ModelPickerSession(this.options.document, () => null));
        return this.#menu.project(item);
    }
    /**
     * Every wall this host mounts reports the models it has on screen, and the model library looks
     * those up before the rest. A failed report offers a person nothing to act on; the next
     * report asks again.
     */
    #shown = (items) => {
        void this.options.catalog.prioritize?.(items).catch(() => undefined);
    };
    /** The owners behind every model menu this host opens. */
    #context() {
        return {
            actions: this.options.catalog,
            updates: this.options.updates,
            feedback: this.options.feedback,
            detectors: this.options.detectors,
            outputs: this.options.outputs,
            detectorDialog: (item) => new ModelDetectorDialog(this.options.document, item, this.options.detectors),
        };
    }
    /** Release model action sessions when the page's model surfaces are retired. */
    dispose() {
        this.#disposed = true;
        this.#galleryMenu?.close();
        this.#galleryMenu = null;
        this.#menu?.dispose();
        this.#menu = null;
    }
}
