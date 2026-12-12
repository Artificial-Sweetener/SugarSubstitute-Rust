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
/** Configure a Comfy workflow while preserving native tab and baseline custody. */
import { isRecord, type UnknownRecord } from '../types/common.js';
import { comfyExtensionManager } from './ComfyExtensionManager.js';
import {
  activeComfyWorkflow,
  comfyWorkflowFiles,
  savedWorkflowPath,
  availableComfyWorkflowTitle,
  comfyWorkflowStoreOr,
  rawComfyOpenWorkflows,
} from './ComfyWorkflowStore.js';
import {
  restoreComfyWorkflowBaseline,
  savedComfyWorkflowBaseline,
  storedComfyWorkflowDocument,
} from './ComfyTrackedDocument.js';

/** A new serialized document never takes the name of a saved workflow in Comfy's lookup. */
export function newComfyWorkflowTitle(app: unknown, title: string): string {
  return availableComfyWorkflowTitle(workflowStore(app), title);
}

function workflowStore(app: unknown): UnknownRecord | null {
  const manager = comfyExtensionManager(app, null);
  return manager ? comfyWorkflowStoreOr(manager, null) : null;
}

/** Load a named graph through Comfy's native creation and graph-validation path. */
export async function openSerializedComfyWorkflow(
  app: unknown,
  graph: unknown,
  title: string,
): Promise<void> {
  if (!isRecord(graph) || Array.isArray(graph)) throw new Error('The workflow has no graph.');
  await openNewComfyDocument(app, title, (name) => load(app, graph, name));
}

/** Let the native loader validate and commit a newly named document. */
export async function openNewComfyDocument<T>(
  app: unknown,
  title: string,
  open: (title: string) => Promise<T>,
): Promise<T> {
  const store = workflowStore(app);
  const name = availableComfyWorkflowTitle(store, title);
  const before = store ? rawComfyOpenWorkflows(store) : null;
  if (!store || !Array.isArray(before)) return await open(name);
  const existing = new Set(before);
  const previous = activeComfyWorkflow(store);
  const opened = (): UnknownRecord | undefined => {
    const rows = rawComfyOpenWorkflows(store);
    return Array.isArray(rows)
      ? rows.find(
          (row): row is UnknownRecord =>
            isRecord(row) && !existing.has(row) && row.filename === name,
        )
      : undefined;
  };
  try {
    const result = await open(name);
    // A native configuration error can resolve without committing a workflow.
    if (!opened()) throw new Error('Comfy did not open the new workflow.');
    return result;
  } catch (error: unknown) {
    await rollbackComfyWorkflowOpen(app, store, previous, opened(), error);
    throw error;
  }
}

/** Close the failed destination and restore the previously active document if still relevant. */
export async function rollbackComfyWorkflowOpen(
  app: unknown,
  store: UnknownRecord,
  previous: unknown,
  opened: UnknownRecord | undefined,
  error: unknown,
): Promise<void> {
  const rows = rawComfyOpenWorkflows(store);
  if (!Array.isArray(rows)) return;
  const active = activeComfyWorkflow(store);
  try {
    if (opened && rows.includes(opened)) {
      const close = store.closeWorkflow;
      if (typeof close !== 'function') throw new Error('Comfy workflow close is unavailable.');
      await Reflect.apply(close, store, [opened]);
    }
    if (
      isRecord(previous) &&
      rows.includes(previous) &&
      (opened ? active === opened : active === previous)
    )
      await activateStoredComfyWorkflow(app, previous);
  } catch (rollback: unknown) {
    throw new AggregateError([error, rollback], 'Workflow import and tab rollback failed.');
  }
}

/** Activate the exact tab and restore its original saved baseline after native configuration. */
export async function activateStoredComfyWorkflow(
  app: unknown,
  workflow: UnknownRecord,
): Promise<void> {
  const graph = storedComfyWorkflowDocument(workflow);
  if (!graph) throw new Error('The restored workflow holds no document.');
  const baseline = savedComfyWorkflowBaseline(workflow);
  const dirty = workflow.isModified === true;
  await load(app, graph, workflow);
  if (baseline) restoreComfyWorkflowBaseline(workflow, baseline, dirty);
}

async function load(
  app: unknown,
  graph: unknown,
  destination: string | UnknownRecord,
): Promise<void> {
  const method = isRecord(app) ? app.loadGraphData : null;
  if (typeof method !== 'function' || !isRecord(graph) || Array.isArray(graph))
    throw new Error('Comfy workflow loading is unavailable.');
  await Reflect.apply(method, app, [graph, true, true, destination]);
}

/** Ask the host for the document only when it does not already hold an editable copy. */
export async function loadComfyWorkflowFile(workflow: UnknownRecord): Promise<void> {
  if (workflow.isLoaded === true) return;
  if (typeof workflow.load !== 'function') throw new Error('This workflow cannot be loaded.');
  await Reflect.apply(workflow.load, workflow, []);
}

/** List and activate the very same Comfy documents used for desktop restoration. */
export class ComfyWorkflowLibrary {
  constructor(private readonly app: unknown) {}

  #store(): UnknownRecord {
    const store = workflowStore(this.app);
    if (!store) throw new Error('Saved workflows are unavailable.');
    return store;
  }

  paths(): string[] {
    const entries = comfyWorkflowFiles(this.#store());
    if (!entries) throw new Error('Saved workflows are unavailable.');
    return entries
      .map(savedWorkflowPath)
      .filter((path): path is string => !!path)
      .sort((a, b) => a.localeCompare(b));
  }

  /** Load closed files once. Never reload a dirty tab or activate a file replaced during loading. */
  async open(path: string): Promise<void> {
    const store = this.#store();
    const previous = activeComfyWorkflow(store);
    const find = () => comfyWorkflowFiles(store)?.find((row) => savedWorkflowPath(row) === path);
    const workflow = find();
    if (!isRecord(workflow)) throw new Error('This workflow is no longer available.');
    if (previous === workflow) return;
    await loadComfyWorkflowFile(workflow);
    if (this.#store() !== store || activeComfyWorkflow(store) !== previous || find() !== workflow)
      throw new Error('The workflow selection changed. Choose the file again.');
    await activateStoredComfyWorkflow(this.app, workflow);
    if (activeComfyWorkflow(store) !== workflow)
      throw new Error('Comfy did not open this workflow.');
  }
}
