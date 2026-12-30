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
import type { WorkflowFileIntent } from './file_drag/DraggedFiles.js';
import { optionalComfyGraphId } from '../graph/ComfyGraphIdentity.js';
import { isRecord, type UnknownRecord } from '../types/common.js';
import type { ComfyGraph } from '../types/graph.js';
import { comfyExtensionManagerValue } from './ComfyExtensionManager.js';
import {
  activeComfyWorkflow,
  comfyWorkflowFiles,
  savedWorkflowPath,
  availableComfyWorkflowTitle,
  rawComfyWorkflowStore,
  rawComfyOpenWorkflows,
} from './ComfyWorkflowStore.js';
import {
  parseComfyWorkflowDocument,
  restoreComfyWorkflowBaseline,
  savedComfyWorkflowBaseline,
  storedComfyWorkflowDocument,
} from './ComfyTrackedDocument.js';

/** A new serialized document never takes the name of a saved workflow in Comfy's lookup. */
export function newComfyWorkflowTitle(app: unknown, title: string): string {
  return availableComfyWorkflowTitle(workflowStore(app), title);
}

/** The path Comfy files a workflow of this title under. */
function temporaryWorkflowPath(title: string): string {
  return 'workflows/' + title + '.json';
}

function workflowStore(app: unknown): UnknownRecord | null {
  const manager = comfyExtensionManagerValue(app);
  const store = isRecord(manager) ? rawComfyWorkflowStore(manager) : null;
  return isRecord(store) ? store : null;
}

/** Load a saved graph into its own native tab and return the workflow ComfyUI opened for it. */
export async function openSerializedComfyWorkflow(
  app: unknown,
  graph: unknown,
  title: string,
): Promise<object> {
  if (!isRecord(graph) || Array.isArray(graph)) throw new Error('The workflow has no graph.');
  return await openNewComfyDocument(app, graph, title, (_name, workflow) => workflow);
}

/** The shown tab, when it holds this very document as it was opened and nobody edited it since. */
function untouchedDocument(
  store: UnknownRecord,
  graph: UnknownRecord,
  title: string,
): UnknownRecord | null {
  const shown = activeComfyWorkflow(store);
  if (
    !isRecord(shown) ||
    shown.isTemporary !== true ||
    shown.isModified === true ||
    shown.path !== temporaryWorkflowPath(title)
  )
    return null;
  const [held, opened] = [storedComfyWorkflowDocument(shown), graph].map((document) =>
    optionalComfyGraphId(document as ComfyGraph | null),
  );
  return held === undefined || opened === undefined || held === opened ? shown : null;
}

/**
 * Open a workflow file's document in a tab of its own. A file opened again onto its own untouched
 * tab is loaded into that tab, as Comfy does by itself. Hosts without workflow tabs keep Comfy's
 * file handling.
 */
export async function openEmbeddedComfyWorkflow(
  app: unknown,
  graph: UnknownRecord,
  title: string,
  args: readonly unknown[],
  delegate: () => Promise<unknown>,
  intent: WorkflowFileIntent,
): Promise<unknown> {
  const store = workflowStore(app);
  if (!store) return await delegate();
  const [openSource, options] = args;
  const loading = {
    openSource,
    deferWarnings: isRecord(options) ? options.deferWarnings : undefined,
  };
  const shown = untouchedDocument(store, graph, title);
  if (!shown)
    return await openNewComfyDocument(app, graph, title, () => undefined, loading, intent);
  intent.requireCurrent();
  await load(app, graph, shown, loading);
  intent.opened(shown, () => workflowStore(app) === store && activeComfyWorkflow(store) === shown);
  return undefined;
}

/** Reserve one native workflow and retain its canonical store object across activation. */
export function reserveComfyWorkflow(store: UnknownRecord, graph: UnknownRecord, title: string) {
  const create = store.createNewTemporary;
  const lookup = store.getWorkflowByPath;
  const rows = rawComfyOpenWorkflows(store);
  if (!Array.isArray(rows) || typeof create !== 'function' || typeof lookup !== 'function')
    throw new Error('Comfy workflow creation is unavailable.');
  const name = availableComfyWorkflowTitle(store, title);
  const path = temporaryWorkflowPath(name);
  const allocated: unknown = Reflect.apply(create, store, [name + '.json', graph]);
  const find = (): unknown => Reflect.apply(lookup, store, [path]);
  const owned = find();
  if (
    !isRecord(allocated) ||
    allocated.path !== path ||
    !isRecord(owned) ||
    owned.path !== path ||
    owned.isTemporary !== true ||
    rows.includes(owned) ||
    typeof owned.content !== 'string' ||
    owned.content !== allocated.content
  )
    throw new Error('Comfy did not allocate the new workflow.');
  return { owned, name, path, find };
}

/** Reserve the document synchronously. Pinia exposes one proxy for the allocator's raw result. */
export async function openNewComfyDocument<T>(
  app: unknown,
  graph: UnknownRecord,
  title: string,
  build: (name: string, workflow: object) => T,
  options?: UnknownRecord,
  intent?: WorkflowFileIntent,
): Promise<T> {
  intent?.requireCurrent();
  const store = workflowStore(app);
  const close = store?.closeWorkflow;
  if (
    !store ||
    typeof close !== 'function' ||
    !isRecord(app) ||
    typeof app.loadGraphData !== 'function'
  )
    throw new Error('Comfy workflow creation is unavailable.');
  const previous = activeComfyWorkflow(store);
  const { owned, name, path, find } = reserveComfyWorkflow(store, graph, title);
  const current = (): boolean =>
    workflowStore(app) === store &&
    find() === owned &&
    owned.path === path &&
    owned.isTemporary === true;
  let activated = false;
  try {
    const document = parseComfyWorkflowDocument(owned.content);
    if (!document || !current()) throw new Error('The allocated workflow is unavailable.');
    await load(app, document, owned, options);
    const open = rawComfyOpenWorkflows(store);
    if (
      !current() ||
      !Array.isArray(open) ||
      !open.includes(owned) ||
      activeComfyWorkflow(store) !== owned
    )
      throw new Error('Comfy did not open the new workflow.');
    activated = true;
    intent?.requireCurrent();
    const result = build(name, owned);
    intent?.opened(owned, () => current() && activeComfyWorkflow(store) === owned);
    return result;
  } catch (error: unknown) {
    if (!current() || owned.isModified === true) throw error;
    try {
      const active = activeComfyWorkflow(store);
      await Reflect.apply(close, store, [owned]);
      const remaining = rawComfyOpenWorkflows(store);
      const selected = activeComfyWorkflow(store);
      if (
        workflowStore(app) === store &&
        isRecord(previous) &&
        Array.isArray(remaining) &&
        remaining.includes(previous) &&
        (active === owned || (!activated && active === previous)) &&
        (selected === owned || selected === previous || selected == null)
      )
        await activateStoredComfyWorkflow(app, previous);
    } catch (rollback: unknown) {
      throw new AggregateError([error, rollback], 'Workflow import and tab rollback failed.');
    }
    throw error;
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
  const store = workflowStore(app);
  const path = workflow.path;
  await load(app, graph, workflow);
  if (
    !store ||
    workflowStore(app) !== store ||
    activeComfyWorkflow(store) !== workflow ||
    workflow.path !== path
  )
    throw new Error('Comfy did not activate the selected workflow.');
  if (baseline) restoreComfyWorkflowBaseline(workflow, baseline, dirty);
}

async function load(
  app: unknown,
  graph: unknown,
  destination: UnknownRecord,
  options?: UnknownRecord,
): Promise<void> {
  const method = isRecord(app) ? app.loadGraphData : null;
  if (typeof method !== 'function' || !isRecord(graph) || Array.isArray(graph))
    throw new Error('Comfy workflow loading is unavailable.');
  await Reflect.apply(method, app, [graph, true, true, destination, ...(options ? [options] : [])]);
}

/** Ask the host for the document only when it does not already hold an editable copy. */
export async function loadComfyWorkflowFile(workflow: UnknownRecord): Promise<void> {
  if (workflow.isLoaded === true) return;
  if (typeof workflow.load !== 'function') throw new Error('This workflow cannot be loaded.');
  await Reflect.apply(workflow.load, workflow, []);
}

/** List and activate the very same Comfy documents used for desktop restoration. */
export class ComfyWorkflowLibrary {
  #generation = 0;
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
    const generation = ++this.#generation;
    const find = () => {
      const candidates = comfyWorkflowFiles(store)?.filter(
        (row) => savedWorkflowPath(row) === path,
      );
      return candidates?.length === 1 ? candidates[0] : undefined;
    };
    const workflow = find();
    if (!isRecord(workflow)) throw new Error('This workflow is no longer available.');
    if (previous === workflow) return;
    await loadComfyWorkflowFile(workflow);
    if (
      generation !== this.#generation ||
      this.#store() !== store ||
      activeComfyWorkflow(store) !== previous ||
      find() !== workflow
    )
      throw new Error('The workflow selection changed. Choose the file again.');
    await activateStoredComfyWorkflow(this.app, workflow);
    if (activeComfyWorkflow(store) !== workflow)
      throw new Error('Comfy did not open this workflow.');
  }
}
