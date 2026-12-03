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
/** Fade graph-only surfaces alongside card travel and preserve their native resting presentation. */
import { settledStyle } from '../../core/SettledStyle.js';
import { closestComfyGraphContainer } from '../../core/ComfyGraphContainer.js';
import { comfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import { COMFY_CANVAS_NAVIGATION } from '../../core/ComfyToolbarLandmarks.js';
import {
  comfyCardNodeId,
  COMFY_IDENTIFIED_NODE_CARD,
  COMFY_NODE_CARD,
} from '../../core/ComfyNodeCardLandmarks.js';
import type { WorkflowMasonrySection } from './WorkflowMasonryProjection.js';

interface GraphSurfaceOpacity {
  value: string;
  priority: string;
  opacity: string;
  inert: boolean;
}

/** Own suppression for unprojected native nodes and graph navigation on the masonry timeline. */
export class WorkflowMasonryGraphReveal {
  readonly #surfaces = new Map<HTMLElement, GraphSurfaceOpacity>();
  #hidden = false;

  /** Reconcile known graph presentation membership at topology lifecycles, never popup activity. */
  reconcile(container: HTMLElement, sections: readonly WorkflowMasonrySection[]): void {
    const participating = new Set(
      sections.flatMap((section) =>
        section.cube
          ? [String(comfyNodeId(section.cube))]
          : section.cards
              .filter((card) => card.visible)
              .map((card) => String(comfyNodeId(card.node))),
      ),
    );
    const root = closestComfyGraphContainer(container) ?? container;
    const nodes = new Set(
      [...root.querySelectorAll<HTMLElement>(COMFY_IDENTIFIED_NODE_CARD)].filter(
        (element) =>
          !element.parentElement?.closest(`${COMFY_NODE_CARD}, .sugarcubes-workflow-masonry`) &&
          !participating.has(comfyCardNodeId(element) ?? ''),
      ),
    );
    for (const control of root.querySelectorAll<HTMLElement>(COMFY_CANVAS_NAVIGATION))
      nodes.add(control);
    for (const [element, saved] of this.#surfaces)
      if (!nodes.has(element)) {
        this.#restore(element, saved);
        this.#surfaces.delete(element);
      }
    for (const element of nodes) {
      if (this.#surfaces.has(element)) continue;
      this.#surfaces.set(element, {
        value: element.style.getPropertyValue('opacity'),
        priority: element.style.getPropertyPriority('opacity'),
        // The host may have set the opacity in this same task; the card returns to that value.
        opacity: settledStyle(element, ['opacity'])?.opacity || '1',
        inert: element.inert ?? false,
      });
      if (this.#hidden) {
        element.style.setProperty('opacity', '0');
        element.inert = true;
      }
    }
  }

  /** Supply concurrent fades while keeping hidden nodes suppressed before an exit can paint. */
  frames(entering: boolean): Array<{ element: HTMLElement; frames: Keyframe[] }> {
    const requests = [...this.#surfaces].map(([element, saved]) => ({
      element,
      frames: [
        { opacity: getComputedStyle(element).opacity || (this.#hidden ? '0' : saved.opacity) },
        { opacity: entering ? '0' : saved.opacity },
      ],
    }));
    this.#hidden = entering;
    // Important native declarations would override the fade; restore their priority at teardown.
    for (const [element, saved] of this.#surfaces) {
      element.style.setProperty('opacity', entering ? '0' : saved.opacity);
      element.inert = true;
    }
    return requests;
  }

  /** Release every retained node and restore exact native inline opacity on teardown. */
  dispose(): void {
    for (const [element, saved] of this.#surfaces) this.#restore(element, saved);
    this.#surfaces.clear();
  }

  /** Preserve host priorities and the absence of inline styling. */
  #restore(element: HTMLElement, saved: GraphSurfaceOpacity): void {
    if (saved.value) element.style.setProperty('opacity', saved.value, saved.priority);
    else element.style.removeProperty('opacity');
    element.inert = saved.inert;
  }
}
