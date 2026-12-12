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
/** Access Comfy's live workflow store and its selected document. */
import { isRecord } from '../types/common.js';
/** Test the store before an installer commits to using the host's workflow capabilities. */
export function hasComfyWorkflowStore(manager) {
    return isRecord(manager.workflow);
}
/** Read once so later host replacements are visible on the next call. */
export function rawComfyWorkflowStore(manager) {
    return manager.workflow;
}
/** Preserve the caller's fallback when the host has no usable workflow store. */
export function comfyWorkflowStoreOr(manager, unavailable) {
    return hasComfyWorkflowStore(manager) ? rawComfyWorkflowStore(manager) : unavailable;
}
/** Read the document once for identity comparisons, tab actions or feature-specific validation. */
export function activeComfyWorkflow(store) {
    return store.activeWorkflow;
}
/** Native saves and renames can temporarily detach a tab while the store is busy. */
export function comfyWorkflowStoreBusy(store) {
    return store.isBusy === true;
}
/** Re-read a validated document when its identity or mode belongs to a live host store. */
export function activeComfyWorkflowOr(store, unavailable) {
    return isRecord(store.activeWorkflow) ? store.activeWorkflow : unavailable;
}
/** Read the current tab list once, including malformed entries for tolerant consumers. */
export function rawComfyOpenWorkflows(store) {
    return store.openWorkflows;
}
/** Preserve the native array and its order after validating every occupied entry. */
export function requireComfyOpenWorkflows(store, malformed) {
    const workflows = rawComfyOpenWorkflows(store);
    if (!Array.isArray(workflows) || !workflows.every(isRecord))
        throw malformed();
    return workflows;
}
/** Capture the current reorder action once for the caller's complete tab operation. */
export function requireComfyWorkflowReorder(store, unavailable) {
    const reorder = store.reorderWorkflows;
    if (typeof reorder !== 'function')
        throw unavailable();
    return reorder;
}
/** Comfy passes a titled graph to its file lookup first. Choose a free title for a new tab. */
export function availableComfyWorkflowTitle(store, title) {
    const lookup = isRecord(store) ? store.getWorkflowByPath : null;
    if (typeof lookup !== 'function')
        return title;
    const stem = title.replace(/\.json$/i, '') || 'Imported Workflow';
    const taken = (name) => Boolean(Reflect.apply(lookup, store, [`workflows/${name}.json`]));
    if (!taken(stem))
        return stem;
    for (let number = 2; number <= 256; number++) {
        const name = `${stem} (${String(number)})`;
        if (!taken(name))
            return name;
    }
    throw new Error('Comfy could not allocate a unique workflow title.');
}
/** Return the native inventory, which includes saved files and temporary documents. */
export function comfyWorkflowFiles(store) {
    const files = store.workflows;
    return Array.isArray(files) ? files : null;
}
/** Exclude temporary tabs and the separate subgraph library. */
export function savedWorkflowPath(workflow) {
    return isRecord(workflow) &&
        workflow.isPersisted === true &&
        workflow.isTemporary !== true &&
        typeof workflow.path === 'string' &&
        workflow.path.startsWith('workflows/') &&
        /\.json$/i.test(workflow.path)
        ? workflow.path
        : null;
}
