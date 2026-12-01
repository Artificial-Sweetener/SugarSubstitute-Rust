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
/** Keep Comfy's docked job panel on the right of the frame, with a way to put it away. */
import { closeComfyJobHistory } from '../../core/ComfySidebarStore.js';
import { COMFY_SIDEBAR_PANEL, COMFY_JOB_HISTORY_PANEL } from '../../core/ComfySidebarPanels.js';
import { PanelReveal } from '../motion/PanelReveal.js';
import { HostSurfaceObserver } from '../../core/HostSurfaceObserver.js';

/**
 * Set on the page root while the queue is docked, for the frame's styles to read.
 *
 * A rule that asked the root whether it "has" a docked panel made the browser restyle the whole
 * page after every change anywhere in it; an attribute this owner keeps costs nothing.
 */
export const GENERATION_QUEUE_DOCKED_ATTRIBUTE = 'data-sc-queue-docked';

/** Find Comfy's docked job panel's side panel, when the queue is docked. */
export function findGenerationQueueDock(document: Document): HTMLElement | null {
  return (
    document
      .querySelector<HTMLElement>(COMFY_JOB_HISTORY_PANEL)
      ?.closest<HTMLElement>(COMFY_SIDEBAR_PANEL) ?? null
  );
}

/** Watch Comfy mount and unmount its docked job panel. */
export function observeGenerationQueueDock(
  document: Document,
  changed: () => void,
): HostSurfaceObserver {
  return new HostSurfaceObserver(document.body, COMFY_JOB_HISTORY_PANEL, changed);
}

/**
 * Present Comfy's docked job panel as the generation queue's pinned sidebar.
 *
 * The panel is Comfy's own side panel, which the frame otherwise keeps hidden together with
 * the icon column that opens and closes it. The frame's styles place the docked panel on the
 * right, where the generation queue has always been pinned, at the fly-out's width; it is not
 * resized. This owner gives it the button that puts it away. Comfy's own choice of side is left
 * alone: changing it rebuilds the workspace.
 */
export class GenerationQueueDock {
  readonly #presence: HostSurfaceObserver;
  readonly #hide: HTMLButtonElement;
  readonly #reveal = new PanelReveal();
  /** The docked side panel last shown, so only a newly docked panel slides in. */
  #shown: HTMLElement | null = null;
  #disposed = false;

  /** Observe only the docked panel's own mount. */
  constructor(
    private readonly document: Document,
    private readonly app: unknown,
    private readonly report: (error: unknown) => void,
  ) {
    this.#hide = document.createElement('button');
    this.#hide.type = 'button';
    this.#hide.className = 'sc-generation-queue-dock-hide';
    this.#hide.setAttribute('aria-label', 'Hide generation queue');
    this.#hide.title = 'Hide generation queue';
    this.#hide.addEventListener('click', this.#close);
    this.#presence = new HostSurfaceObserver(document.body, COMFY_JOB_HISTORY_PANEL, () =>
      this.#reconcile(),
    );
    this.#reconcile();
  }

  /** Remove the owned button and its listener. */
  dispose(): void {
    this.#disposed = true;
    this.#presence.disconnect();
    this.#hide.removeEventListener('click', this.#close);
    this.#hide.remove();
    this.#reveal.dispose();
    this.#markDocked(false);
  }

  #markDocked(docked: boolean): void {
    const root = this.document.documentElement;
    if (root.hasAttribute(GENERATION_QUEUE_DOCKED_ATTRIBUTE) !== docked)
      root.toggleAttribute(GENERATION_QUEUE_DOCKED_ATTRIBUTE, docked);
  }

  /** Keep the hide button in the docked panel through Comfy's re-renders. */
  #reconcile(): void {
    if (this.#disposed) return;
    const panel = this.document.querySelector<HTMLElement>(COMFY_JOB_HISTORY_PANEL);
    this.#markDocked(panel !== null);
    if (!panel) {
      this.#shown = null;
      this.#hide.remove();
      return;
    }
    const side = panel.closest<HTMLElement>(COMFY_SIDEBAR_PANEL) ?? panel;
    if (this.#shown !== side) {
      this.#shown = side;
      this.#reveal.enter(side, 'right');
    }
    const actions =
      panel.querySelector<HTMLElement>('.p-toolbar-start > .ml-auto') ??
      panel.querySelector<HTMLElement>('.p-toolbar-start');
    if (actions && this.#hide.parentElement !== actions) actions.append(this.#hide);
  }

  /**
   * Slide the shown panel out, then run `then`, which puts it away. Every way the queue is put
   * away comes here, so it always leaves with the same motion. With no panel shown, `then` runs at
   * once; while the panel already slides out, `then` runs when that slide ends.
   */
  leave(then: () => void): void {
    const panel = this.document.querySelector<HTMLElement>(COMFY_JOB_HISTORY_PANEL);
    const side = panel?.closest<HTMLElement>(COMFY_SIDEBAR_PANEL) ?? panel;
    if (side) this.#reveal.exit(side, 'right', then);
    else then();
  }

  /** Close the panel through the same owner Comfy's own icon column uses. */
  readonly #close = (): void => {
    this.leave(() => closeComfyJobHistory(this.app, (error) => this.report(error)));
  };
}
