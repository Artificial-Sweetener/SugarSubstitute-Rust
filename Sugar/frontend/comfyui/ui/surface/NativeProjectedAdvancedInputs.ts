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
/** Bind Comfy's advanced footer to the exact projected node and its native disclosure owner. */
import { comfyNodeCollapsed } from '../graph/ComfyNodeFlags.js';
import { COMFY_CARD_ACTIONS, COMFY_NODE_CARD } from '../core/ComfyNodeCardLandmarks.js';
import type { ComfyNode } from '../types/graph.js';
import { nativeAdvancedInputControl } from './NativeAdvancedInputControl.js';
import type { NativeAdvancedInputControl } from './NativeAdvancedInputControl.js';
import type { CardDisclosureMotion } from './motion/CardDisclosureMotion.js';
import { prepareNativePresentation } from './NativePresentationReady.js';

/** Publish the exact-node state owner and stable mount to its optional disclosure presentation. */
export interface NativeProjectedAdvancedInputMount {
  target: HTMLElement;
  control: NativeAdvancedInputControl;
  motion: CardDisclosureMotion;
  present(toggle: () => void, dispose: () => void): () => void;
}

interface AdvancedPresentation {
  toggle(): void;
  dispose(): void;
}

const mounts = new WeakMap<HTMLElement, NativeProjectedAdvancedInputMount>();

/** Resolve a positively registered projection without consulting graph IDs or the application tree. */
export function readProjectedAdvancedInputMount(
  root: HTMLElement,
): NativeProjectedAdvancedInputMount | null {
  const target = root.closest<HTMLElement>('.sugarcubes-native-node-card');
  return target ? (mounts.get(target) ?? null) : null;
}

/** Preserve native footer rendering while sharing advanced state with context actions. */
export class NativeProjectedAdvancedInputs {
  readonly #target: HTMLElement;
  readonly #node: ComfyNode;
  readonly #control: NativeAdvancedInputControl | null;
  #presentation: AdvancedPresentation | null = null;

  /** Bind one node rather than routing projected IDs through the active graph. */
  constructor(
    target: HTMLElement,
    node: ComfyNode,
    refresh: () => void,
    motion: CardDisclosureMotion,
  ) {
    this.#target = target;
    this.#node = node;
    this.#control = nativeAdvancedInputControl(node, () => {
      refresh();
      const root = target.querySelector<HTMLElement>(COMFY_NODE_CARD);
      if (root) prepareNativePresentation(root);
    });
    if (this.#control)
      mounts.set(target, {
        target,
        control: this.#control,
        motion,
        present: (toggle, dispose) => {
          this.#presentation?.dispose();
          const presentation = { toggle, dispose };
          this.#presentation = presentation;
          return () => {
            if (this.#presentation === presentation) this.#presentation = null;
          };
        },
      });
    target.addEventListener('click', this.#toggle, true);
  }

  /**
   * Keep advanced controls available only on an expanded card with owned advanced fields. The
   * footer holds the disclosure button, or is that button where the host renders it bare.
   */
  reconcile(footer: HTMLElement): void {
    const disclosure =
      footer.matches(COMFY_CARD_ACTIONS.advancedInputs) ||
      footer.querySelector(COMFY_CARD_ACTIONS.advancedInputs) !== null;
    const shown = this.#control !== null && !comfyNodeCollapsed(this.#node) && disclosure;
    if (footer.hidden === shown) footer.hidden = !shown;
    if (shown) footer.style.removeProperty('display');
    else if (
      footer.style.display !== 'none' ||
      footer.style.getPropertyPriority('display') !== 'important'
    )
      footer.style.setProperty('display', 'none', 'important');
  }

  /** Return footer interaction to Comfy when its projected card is unmounted. */
  dispose(): void {
    mounts.delete(this.#target);
    this.#presentation?.dispose();
    this.#presentation = null;
    this.#target.removeEventListener('click', this.#toggle, true);
  }

  /** Apply the same exact-node transition used by the context menu. */
  readonly #toggle = (event: Event): void => {
    if (!(event.target instanceof Element) || !this.#control) return;
    const button = event.target.closest<HTMLButtonElement>(COMFY_CARD_ACTIONS.advancedInputs);
    if (!button || !this.#target.contains(button) || button.disabled) return;
    event.stopImmediatePropagation();
    if (this.#presentation) this.#presentation.toggle();
    else this.#control.setShown(!this.#control.shown());
  };
}
