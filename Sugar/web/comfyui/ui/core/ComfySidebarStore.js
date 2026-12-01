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
/** Read the sidebar capabilities Comfy exposes to the application menu and queue. */
import { comfyExtensionManagerValue } from './ComfyExtensionManager.js';
import { isRecord } from '../types/common.js';
/** The sidebar tab id Comfy gives its job history. */
export const COMFY_JOB_HISTORY_TAB = 'job-history';
/** Resolve the current store at the caller's lifecycle point, including while Comfy is starting. */
export function comfySidebarStore(app) {
    const manager = comfyExtensionManagerValue(app);
    const store = isRecord(manager) ? manager.sidebarTab : null;
    return isRecord(store) ? store : null;
}
/** The application menu needs the registered tab list and its corresponding toggle together. */
export function registeredComfySidebar(app) {
    const store = comfySidebarStore(app);
    if (!store || !Array.isArray(store.sidebarTabs) || typeof store.toggleSidebarTab !== 'function')
        return null;
    const toggle = store.toggleSidebarTab;
    return {
        tabs: store.sidebarTabs,
        active: store.activeSidebarTabId,
        toggle: (id) => toggle.call(store, id),
    };
}
/** Compare against the active tab without requiring a registered list or a toggle method. */
export function activeComfySidebarTab(store, id) {
    return store !== null && store.activeSidebarTabId === id;
}
/** Queue actions can use a partial store with no registered list. Only the dock button reports call failures. */
export function toggleComfySidebarTab(store, id, report) {
    const toggle = store.toggleSidebarTab;
    if (typeof toggle !== 'function')
        return;
    if (!report) {
        Reflect.apply(toggle, store, [id]);
        return;
    }
    try {
        const result = Reflect.apply(toggle, store, [id]);
        if (result instanceof Promise)
            result.catch((error) => report(error));
    }
    catch (error) {
        report(error);
    }
}
/** Re-read the active tab after the leave animation; a replacement tab stays open. */
export function closeComfyJobHistory(app, report) {
    const store = comfySidebarStore(app);
    if (store && activeComfySidebarTab(store, COMFY_JOB_HISTORY_TAB))
        toggleComfySidebarTab(store, COMFY_JOB_HISTORY_TAB, report);
}
