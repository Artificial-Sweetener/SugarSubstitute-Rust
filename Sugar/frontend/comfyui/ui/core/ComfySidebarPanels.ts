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
/** DOM landmarks shared by the frame's ordinary sidebar, pinned queue and corresponding styles. */
export const COMFY_SIDEBAR_PANEL = '.side-bar-panel';
/** Comfy's job history panel inside the sidebar. */
export const COMFY_JOB_HISTORY_PANEL = '[data-testid="job-history-sidebar"]';

/** Whether the open sidebar panel is Comfy's job history, which the pinned queue keeps for itself. */
export function showsComfyJobHistory(panel: ParentNode): boolean {
  return panel.querySelector(COMFY_JOB_HISTORY_PANEL) !== null;
}

/** Comfy's docked job history panel, and the side panel it is mounted in when there is one. */
export interface ComfyJobHistoryDock {
  readonly panel: HTMLElement;
  readonly side: HTMLElement | null;
}

/** Find Comfy's docked job history panel: the first one in the document, with its own wrapper. */
export function findComfyJobHistoryDock(document: Document): ComfyJobHistoryDock | null {
  const panel = document.querySelector<HTMLElement>(COMFY_JOB_HISTORY_PANEL);
  return panel ? { panel, side: panel.closest<HTMLElement>(COMFY_SIDEBAR_PANEL) } : null;
}

/** The close button Comfy gives every sidebar tab but job history from 1.57 on. */
const COMFY_SIDEBAR_CLOSE = '[data-testid="sidebar-close-button"]';

/** Whether the open sidebar panel already closes from a button of Comfy's own. */
export function hasComfySidebarClose(panel: ParentNode): boolean {
  return panel.querySelector(COMFY_SIDEBAR_CLOSE) !== null;
}

/** The header Comfy gives every sidebar tab. */
const COMFY_SIDEBAR_TAB_HEADER = '.comfy-vue-side-bar-header';

/** The trailing actions of a sidebar tab whose header is a PrimeVue toolbar, before Comfy 1.57. */
export const COMFY_SIDEBAR_TOOLBAR_ACTIONS = `${COMFY_SIDEBAR_TAB_HEADER} .p-toolbar-end`;

/**
 * Locate where a sidebar tab keeps its header actions.
 *
 * Before Comfy 1.57 the header is a PrimeVue toolbar whose start section carries them; from 1.57
 * it is a title row whose last cell does.
 */
export function findComfySidebarHeaderActions(panel: ParentNode): HTMLElement | null {
  const toolbar =
    panel.querySelector<HTMLElement>('.p-toolbar-start > .ml-auto') ??
    panel.querySelector<HTMLElement>('.p-toolbar-start');
  if (toolbar) return toolbar;
  const cell = panel.querySelector(COMFY_SIDEBAR_TAB_HEADER)?.firstElementChild?.lastElementChild;
  return cell instanceof HTMLElement ? cell : null;
}
