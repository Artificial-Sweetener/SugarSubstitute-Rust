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
/** Adapt Comfy's floating selection toolbox for one selected Cube. */

import { HiddenComfyControls } from './ComfyControlVisibility.js';
import { establishedComfyNodeProperties } from '../graph/ComfyNodeProperties.js';
import { COMFY_SELECTION_TOOLBOX } from '../core/ComfyToolbarLandmarks.js';
import type { CubeNode } from '../cube/node/ComfyCubeNodeFactory.js';
import type {
  ComfyCubeSaveButtonPresentationState,
  ComfyCubeSaveButtonPresenter,
} from './ComfyCubeSaveButtonPresenter.js';
import type { ComfyCubeCardVisibilityToolboxPresenter } from './ComfyCubeCardVisibilityToolboxPresenter.js';

export interface CubeVersionToolboxOwner {
  present(anchor: HTMLButtonElement, node: CubeNode): HTMLElement;
  clear(): void;
  dispose(): void;
}

/** The subgraph conversion and Info quick actions where Comfy identifies them by test id. */
const QUICK_ACTION_SELECTORS = [
  '[data-testid="convert-to-subgraph-button"]',
  '[data-testid="info-button"]',
] as const;
/**
 * The icons of the same quick actions where Comfy renders them as generic toolbox buttons (expand
 * unpacks, shrink converts); each action is the button the icon sits directly in.
 */
const QUICK_ACTION_ICONS =
  'i[class~="icon-[lucide--expand]"], i[class~="icon-[lucide--shrink]"], i[class~="icon-[lucide--info]"]';

/** Own reversible mutations and Cube-owned actions inside Comfy's selection toolbox. */
export class ComfyCubeSelectionToolboxAdapter {
  readonly #document: Document;
  readonly #saveButton: ComfyCubeSaveButtonPresenter;
  readonly #cardVisibility: ComfyCubeCardVisibilityToolboxPresenter;
  readonly #versions: CubeVersionToolboxOwner;
  readonly #hiddenControls = new HiddenComfyControls('selection');
  readonly #saveButtonStates = new Map<HTMLButtonElement, ComfyCubeSaveButtonPresentationState>();

  /** Bind focused presenters to the stable selection-toolbox host anchor. */
  constructor(options: {
    document: Document;
    saveButton: ComfyCubeSaveButtonPresenter;
    cardVisibility: ComfyCubeCardVisibilityToolboxPresenter;
    versions: CubeVersionToolboxOwner;
  }) {
    this.#document = options.document;
    this.#saveButton = options.saveButton;
    this.#cardVisibility = options.cardVisibility;
    this.#versions = options.versions;
  }

  /** Reconcile the toolbox for one selected Cube, or restore it for other selections. */
  present(cube: CubeNode | null): void {
    if (!cube) {
      this.clear();
      return;
    }
    const toolbox = this.#document.querySelector<HTMLElement>(COMFY_SELECTION_TOOLBOX);
    if (!toolbox) {
      this.#cardVisibility.clear();
      return;
    }
    for (const selector of QUICK_ACTION_SELECTORS) {
      for (const element of toolbox.querySelectorAll<HTMLElement>(selector))
        this.#hiddenControls.hide(element);
    }
    for (const icon of toolbox.querySelectorAll(QUICK_ACTION_ICONS)) {
      const button = icon.parentElement;
      if (button instanceof HTMLButtonElement) this.#hiddenControls.hide(button);
    }
    const saveIcon = toolbox.querySelector<HTMLElement>('i[class*="lucide--book-open"]');
    const saveButton = saveIcon?.closest<HTMLButtonElement>('button');
    if (saveIcon && saveButton) {
      const state = this.#saveButton.present(
        saveButton,
        saveIcon,
        'Save Cube',
        this.#saveButtonStates.get(saveButton),
      );
      if (!this.#saveButtonStates.has(saveButton)) this.#saveButtonStates.set(saveButton, state);
      const identity = establishedComfyNodeProperties(cube).sugarcubes_cube;
      const hasVersion =
        identity &&
        typeof identity === 'object' &&
        typeof Reflect.get(identity, 'cube_id') === 'string' &&
        typeof Reflect.get(identity, 'cube_version') === 'string' &&
        establishedComfyNodeProperties(cube).sugarcubes_kind !== 'cube_draft';
      const anchor = hasVersion ? this.#versions.present(saveButton, cube) : saveButton;
      if (!hasVersion) this.#versions.clear();
      this.#cardVisibility.present(anchor, cube);
    } else {
      this.#versions.clear();
      this.#cardVisibility.clear();
    }
    const configure = toolbox
      .querySelector('i[class*="lucide--settings-2"]')
      ?.closest<HTMLElement>('button');
    if (configure) this.#hiddenControls.hide(configure);
  }

  /** Restore every host mutation owned by this toolbox adapter. */
  clear(): void {
    this.#cardVisibility.clear();
    this.#versions.clear();
    this.#hiddenControls.restore();
    for (const [element, state] of this.#saveButtonStates) this.#saveButton.restore(element, state);
    this.#saveButtonStates.clear();
  }

  /** Release Cube-owned toolbox DOM and restore Comfy's controls. */
  dispose(): void {
    this.#cardVisibility.dispose();
    this.#versions.dispose();
    this.clear();
  }
}
