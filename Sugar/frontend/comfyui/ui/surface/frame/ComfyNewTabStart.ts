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
/** Open new tabs on the canvas while the Substitute frame is on. */
import { whenHostComfyStore } from '../../core/ComfyPiniaStores.js';
import { isRecord } from '../../types/common.js';

/**
 * Decline ComfyUI's start screen for every tab it is offered to.
 *
 * From frontend 1.62, ComfyUI lays a start screen over a new tab and puts away its toolbars and
 * side panel while it shows. The frame's own controls stand in those toolbars, and the output
 * canvas and the masonry workspace share the space the screen would cover. So the frame answers
 * each offer as the screen's own "Empty workflow" does, before it is drawn, and a new tab opens on
 * the canvas as it does on every other ComfyUI.
 */
export function declineComfyStartScreen(
  document: Document,
  openTabs: () => readonly unknown[],
): () => void {
  let stop: (() => void) | null = null;
  const withdraw = whenHostComfyStore(document, 'newTabStart', (store) => {
    if (!isRecord(store)) return;
    const { dismiss, $onAction: onAction } = store;
    if (typeof dismiss !== 'function' || typeof onAction !== 'function') return;
    for (const tab of openTabs()) dismiss(tab);
    const release: unknown = onAction(
      (action: {
        readonly name: string;
        readonly args: readonly unknown[];
        after(then: () => void): void;
      }) => {
        if (action.name === 'offer') action.after(() => void dismiss(action.args[0]));
      },
    );
    stop = typeof release === 'function' ? () => void release() : null;
  });
  return () => {
    withdraw();
    stop?.();
    stop = null;
  };
}
