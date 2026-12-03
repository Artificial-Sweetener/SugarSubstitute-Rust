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
/** Identify mounted native toolbar landmarks within the caller's document, panel or row. */
export const COMFY_ACTION_BAR = '.actionbar-container';
/** Comfy 1.57 names one group holding the mode switch and the workflow menu trigger. */
const WORKFLOW_ACTIONS_GROUP = '[role="group"][aria-label="Workflow actions"]';
/** The workflow actions control observed when Comfy mounts or replaces its toolbar: a button before 1.57. */
export const COMFY_WORKFLOW_ACTIONS =
  'button[aria-label="Workflow actions"],[role="group"][aria-label="Workflow actions"]';

/** Native running-job button used by generation controls and disabled-state observation. */
export const COMFY_CANCEL_CURRENT_RUN = 'button[aria-label="Cancel current run"]';
/** The primary Run button of the native queue button group. */
export const COMFY_RUN_BUTTON = 'button[data-testid="queue-button"]';
/** Comfy's native minimap container in the active graph panel. */
export const COMFY_MINIMAP = '.minimap-main-container';
/** Native navigation surfaces suppressed while masonry covers the canvas. */
export const COMFY_CANVAS_NAVIGATION = `[aria-label="Canvas Toolbar"], ${COMFY_MINIMAP}`;

/** The card Comfy 1.57 seats its action bar in, which stacks as a layer of its own. */
const COMFY_ACTION_BAR_CARD = '[data-testid="action-bar-card"]';

/** Locate the card that holds an action bar, on hosts that seat the bar in one. */
export function findComfyActionBarCard(bar: Element): HTMLElement | null {
  return bar.closest<HTMLElement>(COMFY_ACTION_BAR_CARD);
}

/** Locate the first native action bar inside the active search surface. */
export function findComfyActionBar(root: ParentNode | null | undefined): HTMLElement | null {
  return root?.querySelector<HTMLElement>(COMFY_ACTION_BAR) ?? null;
}

/** Locate the workflow actions control using the same landmark as the mount observer. */
export function findComfyWorkflowActions(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>(COMFY_WORKFLOW_ACTIONS);
}

/** Locate the wrapper that holds the mode switch beside the workflow menu trigger. */
export function findComfyWorkflowSelector(root: ParentNode): HTMLElement | null {
  const actions = findComfyWorkflowActions(root);
  if (!actions) return null;
  return actions.matches(WORKFLOW_ACTIONS_GROUP) ? actions : actions.parentElement;
}

/** Native selection toolbox observed by Cube actions and hidden by projected workspaces. */
export const COMFY_SELECTION_TOOLBOX = '[data-testid="selection-toolbox"]';

/** The native queue anchor used by the frame, Output Canvas and masonry. */
export const COMFY_QUEUE_TOGGLE = '[data-testid="queue-overlay-toggle"]';

/** The native flyout beside the queue toolbar toggle. */
export const COMFY_QUEUE_FLYOUT = '[data-testid="queue-progress-overlay"]';
