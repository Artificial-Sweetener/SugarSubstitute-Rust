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
import { ContextMenu, type ContextMenuEntry } from '../menus/ContextMenu.js';
import type { ModelPickerHostOptions } from './ModelPickerHost.js';
import { ModelDetectorDialog } from './ModelDetectorDialog.js';
import { ModelPickerSession } from './ModelPickerSession.js';
import { ModelMenu, type ModelContextOptions } from './ModelMenu.js';
import type { ModelPickerAppearance } from './ModelPickerAppearance.js';
import type { ModelCatalogItem } from './ModelCatalog.js';
import type { ModelCompatibilityContext } from './ModelCompatibility.js';
import { liveCatalogModels } from './LiveCatalogModels.js';
import { orderModelsByTitle } from './ModelPickerChoices.js';
import { mountModelGallery } from './vue/ModelGalleryVueRuntime.js';
import { openModelChooser } from './vue/ModelChooserVueRuntime.js';
import type { ModelPickerRectangle } from './ModelPickerPlacement.js';
import type { ModelGalleryArrow, ModelGalleryEvents } from './vue/ModelGalleryVueRuntime.js';

/** One inline picker surface showing another owner's model candidates. */
export interface ModelGallerySurface {
  /** The picker popup surface holding the wall; the caller places it. */
  readonly element: HTMLElement;
  /** Show these models in order with one current model. */
  update(items: readonly ModelCatalogItem[], active: number, activeId?: string): void;
  /** The model one arrow key away from `active` on the wall as it is laid out now. */
  neighbor(active: number, key: ModelGalleryArrow): number;
  dispose(): void;
}

/** Keep the chooser, inline wall and their model actions under the same menu lifetime. */
export class ModelPickerGalleries {
  #menu: ModelMenu | null = null;
  #galleryMenu: ContextMenu | null = null;
  #disposed = false;

  constructor(
    private readonly options: ModelPickerHostOptions,
    private readonly appearance: ModelPickerAppearance,
  ) {}

  /**
   * Mount the picker's popup surface and wall for an owner that keeps its own candidates.
   *
   * The surface is laid out by its container and themed like every picker popup, whether or not
   * field pickers are enabled.
   */
  mountGallery(events: ModelGalleryEvents): ModelGallerySurface {
    const element = this.options.document.createElement('div');
    element.className = 'sc-model-popup sc-model-popup-inline';
    const gallery = mountModelGallery(
      element,
      {
        ...events,
        context: (item, event) => {
          const entries = this.modelMenu(item);
          if (!entries.length) return;
          this.#galleryMenu ??= new ContextMenu(this.options.document);
          this.#galleryMenu.open({
            label: 'Model actions',
            entries,
            anchor: { kind: 'pointer', x: event.clientX, y: event.clientY },
          });
        },
      },
      this.#shown,
    );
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
  async chooseModel(
    kind: string,
    label: string,
    anchor: ModelPickerRectangle,
    compatibility?: () => ModelCompatibilityContext | null,
  ): Promise<ModelCatalogItem | null> {
    const catalog = this.options.catalog;
    const held = catalog.current() ?? (await catalog.load());
    if (this.#disposed) return null;
    const items = liveCatalogModels(
      catalog,
      held,
      (snapshot) => orderModelsByTitle(snapshot.items.filter((item) => item.kind === kind)),
      this.options.reportError,
    );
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
        if (chooser.popup) this.appearance.release(chooser.popup);
        resolve(item);
      });
      if (chooser.popup) this.appearance.track(chooser.popup);
    });
  }

  /**
   * The rows about one model, for a menu SugarCubes opens outside the picker, such as a prompt's
   * LoRA banner: the same rows every model picker surface shows.
   */
  modelMenu(item: ModelCatalogItem): readonly ContextMenuEntry[] {
    if (this.#disposed) return [];
    // A model chosen here belongs to no workflow field, so a chosen version applies nowhere.
    this.#menu ??= new ModelMenu(
      this.#context(),
      new ModelPickerSession(this.options.document, () => null),
    );
    return this.#menu.project(item);
  }

  /**
   * Every wall this host mounts reports the models it has on screen, and the model library looks
   * those up before the rest. A failed report offers a person nothing to act on; the next
   * report asks again.
   */
  readonly #shown = (items: readonly ModelCatalogItem[]): void => {
    void this.options.catalog.prioritize?.(items).catch(() => undefined);
  };

  /** The owners behind every model menu this host opens. */
  #context(): ModelContextOptions {
    return {
      actions: this.options.catalog,
      updates: this.options.updates,
      feedback: this.options.feedback,
      detectors: this.options.detectors,
      outputs: this.options.outputs,
      detectorDialog: (item) =>
        new ModelDetectorDialog(this.options.document, item, this.options.detectors),
    };
  }

  /** Release model action sessions when the page's model surfaces are retired. */
  dispose(): void {
    this.#disposed = true;
    this.#galleryMenu?.close();
    this.#galleryMenu = null;
    this.#menu?.dispose();
    this.#menu = null;
  }
}
