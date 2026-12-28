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
import { comfyBreadcrumb } from './ComfyBreadcrumbLandmarks.js';
import { COMFY_GRAPH_CONTAINER } from './ComfyGraphContainer.js';

/** Native action container shared by docked and framed controls. */
export const COMFY_ACTION_BAR = '.actionbar-container';
const WORKFLOW_ACTIONS_GROUP = '[role="group"][data-testid="view-mode-toggle"]';
/** Observe both semantic hosts and older wrappers exposing only the accessible name. */
export const COMFY_WORKFLOW_ACTIONS = [
  WORKFLOW_ACTIONS_GROUP,
  `${comfyBreadcrumb.root} > * > button[aria-haspopup="menu"]`,
  'button[aria-label="Workflow actions"]',
  '[role="group"][aria-label="Workflow actions"]',
].join(',');

/** Keep the chrome boundary independent of the graph renderer and node inventory. */
export const COMFY_TOOLBAR_MOUNTS = `${COMFY_GRAPH_CONTAINER.byId},${COMFY_ACTION_BAR}`;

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

/** Report the first missing or ambiguous mount before placement. */
export type ToolbarLocation =
  | { readonly status: 'ready'; readonly graph: HTMLElement; readonly bar: HTMLElement }
  | { readonly status: 'pending' | 'ambiguous'; readonly reason: 'graph' | 'bar' };

/**
 * Tell whether the host put this part of the page away. `aria-hidden` says nothing of the kind:
 * ComfyUI's dialogs set it on everything behind them, which stays on screen.
 */
export function isPutAway(element: Element): boolean {
  return element.closest('[hidden],[inert]') !== null;
}

/**
 * Exclude retired branches, including a bar kept alive under a hidden host wrapper.
 *
 * A host that puts its bars away marks them inert and fades them. Opacity is only the fade: a bar
 * coming back is live from the first frame of it, and nothing changes in the page when it ends.
 */
function eligible(element: HTMLElement): boolean {
  if (!element.isConnected || isPutAway(element)) return false;
  if (element.checkVisibility) return element.checkVisibility({ visibilityProperty: true });
  for (let current: HTMLElement | null = element; current; current = current.parentElement) {
    const style = element.ownerDocument.defaultView?.getComputedStyle(current);
    if (style?.display === 'none' || style?.visibility === 'hidden') return false;
  }
  return true;
}

/** Require one active graph before looking inside it. A narrower caller cannot break a tie. */
export function locateComfyToolbar(mounts: readonly HTMLElement[]): ToolbarLocation {
  const graphs = mounts.filter(
    (element) => element.matches(COMFY_GRAPH_CONTAINER.byId) && eligible(element),
  );
  const [graph] = graphs;
  if (!graph || graphs.length !== 1)
    return { status: graphs.length ? 'ambiguous' : 'pending', reason: 'graph' };
  const bars = mounts.filter(
    (element) =>
      element.matches(COMFY_ACTION_BAR) &&
      element.closest(COMFY_GRAPH_CONTAINER.byId) === graph &&
      eligible(element),
  );
  const [bar] = bars;
  if (!bar || bars.length !== 1)
    return { status: bars.length ? 'ambiguous' : 'pending', reason: 'bar' };
  return { status: 'ready', graph, bar };
}

/** Pair workflow chrome with the bar in the nearest row without crossing a shell boundary. */
export function workflowRow(bar: HTMLElement, graph: HTMLElement) {
  for (let line = bar.parentElement; line && line !== graph; line = line.parentElement) {
    const actions = [...line.querySelectorAll<HTMLElement>(COMFY_WORKFLOW_ACTIONS)].filter(
      (action) =>
        !bar.contains(action) &&
        !action.parentElement?.closest(WORKFLOW_ACTIONS_GROUP) &&
        !isPutAway(action),
    );
    if (!actions.length) continue;
    const [action] = actions;
    if (!action || actions.length !== 1) return null;
    const selector = action.matches('[role="group"]') ? action : action.parentElement;
    if (!selector || selector.contains(bar)) return null;
    return { line, action, selector };
  }
  return null;
}

/** Native selection toolbox observed by Cube actions and hidden by projected workspaces. */
export const COMFY_SELECTION_TOOLBOX = '[data-testid="selection-toolbox"]';

/** The native queue anchor used by the frame, Output Canvas and masonry. */
export const COMFY_QUEUE_TOGGLE = '[data-testid="queue-overlay-toggle"]';

/** The native flyout beside the queue toolbar toggle. */
export const COMFY_QUEUE_FLYOUT = '[data-testid="queue-progress-overlay"]';
