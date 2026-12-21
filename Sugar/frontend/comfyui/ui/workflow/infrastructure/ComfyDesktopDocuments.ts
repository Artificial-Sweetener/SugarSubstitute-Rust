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
/** Capture and materialize Comfy-owned documents through the exposed workflow and graph surfaces. */
import { optionalComfyGraphId } from '../../graph/ComfyGraphIdentity.js';
import {
  activateStoredComfyWorkflow,
  loadComfyWorkflowFile,
  reserveComfyWorkflow,
} from '../../core/ComfyWorkflowOpening.js';
import {
  hasComfyApplicationCanvasRecord,
  storedComfyApplicationCanvas,
} from '../../core/ComfyApplicationCanvas.js';
import {
  comfyTrackedGraph,
  comfyTrackedBaseline,
  savedComfyWorkflowBaseline,
  storedComfyWorkflowDocument,
  comfyTrackedViewport,
} from '../../core/ComfyTrackedDocument.js';
import { comfyWorkflowTracker, checkedWorkflowTracker } from '../../core/ComfyTrackedWorkflow.js';
import { comfyCanvasTransform } from '../../core/ComfyCanvasTransform.js';
import { comfyApplicationRootGraph } from '../../core/ComfyApplicationGraph.js';
import { comfyExtensionManager } from '../../core/ComfyExtensionManager.js';
import {
  activeComfyWorkflow,
  requireComfyOpenWorkflows,
  requireComfyWorkflowReorder,
  hasComfyWorkflowStore,
  rawComfyWorkflowStore,
} from '../../core/ComfyWorkflowStore.js';
import {
  SESSION_DOCUMENT_BYTES,
  sessionGraph,
  sessionJsonScalars,
  utf8Bytes,
  isSessionDocument,
} from '../../core/embedded/SessionRuntime.js';
import type { SessionDocument } from '../../../../../integrations/contracts/SessionProtocol.generated.js';
import type { SessionEntry } from '../../../../../integrations/contracts/SessionCheckpointV2Protocol.generated.js';

import { isRecord, type UnknownRecord } from '../../types/common.js';
import type { WorkflowSessionContext } from '../../execution/domain/WorkflowSession.js';
import type { WorkflowSessionStore } from '../../execution/application/WorkflowSessionStore.js';
import type { ComfyWorkflowSessionAdapter } from '../../execution/infrastructure/ComfyWorkflowSessionAdapter.js';
import { DesktopSessionRefusal } from '../domain/DesktopSession.js';
import { readComfyWorkflowInputState } from '../../input_canvas/infrastructure/ComfyWorkflowInputState.js';

export interface ComfyDesktopDocumentsOptions {
  readonly app: unknown;
  readonly sessions: WorkflowSessionStore;
  readonly adapter: Pick<
    ComfyWorkflowSessionAdapter,
    'readHostWorkflow' | 'identifyHostWorkflow' | 'refresh'
  >;
}

/**
 * Capture Comfy-owned documents, match a checkpoint to the tabs Comfy restored, and reopen the
 * tabs the checkpoint holds that Comfy did not.
 *
 * The checkpoint decides which tabs are open and in what order. Comfy reopens tabs from its own
 * page storage, which can miss some after the app was not closed; this owner reopens those the
 * way Comfy restores its own, in the background, and never closes or reloads a tab.
 */
export class ComfyDesktopDocuments {
  readonly #app: UnknownRecord;
  readonly #workflow: UnknownRecord;
  readonly #sourceIdentities = new WeakMap<object, string | null>();
  readonly #matched = new Map<string, UnknownRecord>();

  /** Release tab references when the restoration transaction ends. */
  releaseMatches(): void {
    this.#matched.clear();
  }

  /** Validate deployed capabilities once; missing capability disables desktop capture. */
  constructor(private readonly options: ComfyDesktopDocumentsOptions) {
    const app = options.app;
    const manager = comfyExtensionManager(app, null);
    if (!isRecord(app) || !manager || !hasComfyWorkflowStore(manager))
      throw new TypeError('Comfy desktop workflow capabilities are unavailable.');
    this.#app = app;
    this.#workflow = rawComfyWorkflowStore(manager);
  }

  /**
   * Reopen, in the background, every checkpoint tab Comfy did not reopen, and put the checkpoint's
   * tabs first in its order. A saved workflow reopens from its file; an unsaved one, or a saved
   * one whose file is gone, reopens as an unsaved workflow holding the checkpoint's document.
   * Returns whether any tab was reopened.
   */
  reopen(entries: readonly SessionEntry[], missing: ReadonlySet<string>): boolean {
    if (!missing.size) return false;
    const store = this.#workflow;
    const byPath = store.getWorkflowByPath;
    if (typeof byPath !== 'function')
      throw new TypeError('Comfy workflow reopening is unavailable.');
    const paths: string[] = [];
    const existing = this.#open();
    for (const entry of entries) {
      const document = entry.document;
      let workflow: unknown =
        this.#matched.get(entry.id) ??
        (!document.temporary && document.path
          ? Reflect.apply(byPath, store, [document.path])
          : null);
      if (
        missing.has(entry.id) &&
        (!isRecord(workflow) ||
          existing.includes(workflow) ||
          workflow.isTemporary === true ||
          typeof workflow.path !== 'string' ||
          workflow.path !== document.path ||
          paths.includes(workflow.path))
      ) {
        const graph = parseGraph(document.graphJson);
        if (!graph) throw new TypeError('Invalid checkpoint graph.');
        workflow = reserveComfyWorkflow(store, graph, document.name).owned;
      }
      if (isRecord(workflow) && typeof workflow.path === 'string') {
        this.#matched.set(entry.id, workflow);
        paths.push(workflow.path);
      }
    }
    // Comfy keeps the given paths first, in order, then any other tab it already had open.
    invoke(store, 'openWorkflowsInBackground', { left: paths });
    return true;
  }

  /**
   * Put the checkpoint's tabs first, in its order, whichever of them Comfy restored itself and
   * whichever were reopened; any other tab keeps its order after them.
   */
  arrange(entries: readonly SessionEntry[]): void {
    const reorder = requireComfyWorkflowReorder(
      this.#workflow,
      () => new TypeError('Comfy workflow reordering is unavailable.'),
    );
    let place = 0;
    for (const entry of entries) {
      const open = this.#open();
      // Tabs before `place` are already arranged; the entry's tab is found among the rest.
      const matched =
        this.#matched.get(entry.id) ?? matchDocument(open.slice(place), entry.document);
      const from = open.findIndex((workflow, index) => index >= place && workflow === matched);
      if (from < 0) continue;
      if (from !== place) Reflect.apply(reorder, this.#workflow, [from, place]);
      place += 1;
    }
  }

  /**
   * Show the tab of `document` as Comfy opens a tab: read its document if Comfy has not, then
   * load it into that tab. Returns whether the shown tab changed.
   */
  async activate(entry: SessionEntry, current: () => boolean): Promise<boolean> {
    const workflow = this.#matched.get(entry.id) ?? matchDocument(this.#open(), entry.document);
    const previous = activeComfyWorkflow(this.#workflow);
    if (!workflow) return false;
    const path = workflow.path;
    const valid = (): boolean =>
      current() && this.#open().includes(workflow) && workflow.path === path;
    assertCurrent(valid);
    if (workflow === previous) return false;
    await loadComfyWorkflowFile(workflow);
    assertCurrent(() => valid() && activeComfyWorkflow(this.#workflow) === previous);
    await activateStoredComfyWorkflow(this.#app, workflow);
    assertCurrent(valid);
    return true;
  }

  /** A fresh WebView starts with a blank temporary tab before receiving the imported workspace. */
  pythonStartupTab(entries: readonly SessionEntry[]): UnknownRecord | undefined {
    const open = this.#open();
    const tab = open[0];
    if (
      open.length !== 1 ||
      !tab ||
      !entries.length ||
      entries.some((entry) => describes(tab, entry.document))
    )
      return undefined;
    return tab === activeComfyWorkflow(this.#workflow) && this.#blankStartupTab(tab)
      ? tab
      : undefined;
  }

  /** Retire only the original, still empty starter after the imported active tab is visible. */
  async closePythonStartupTab(tab: UnknownRecord): Promise<void> {
    if (
      tab !== activeComfyWorkflow(this.#workflow) &&
      this.#open().includes(tab) &&
      this.#blankStartupTab(tab)
    )
      await invoke(this.#workflow, 'closeWorkflow', tab);
  }

  #blankStartupTab(tab: UnknownRecord): boolean {
    if (tab.isTemporary !== true || tab.isModified === true || tab.filename !== 'Unsaved Workflow')
      return false;
    const tracker = checkedWorkflowTracker(tab);
    const graph = (tracker ? comfyTrackedGraph(tracker) : undefined) ?? parseGraph(tab.content);
    return (
      isRecord(graph) &&
      Array.isArray(graph.nodes) &&
      graph.nodes.length === 0 &&
      ['links', 'groups'].every(
        (key) => graph[key] === undefined || (Array.isArray(graph[key]) && graph[key].length === 0),
      ) &&
      !graph.definitions
    );
  }

  /** Comfy's open tabs, in their order. */
  #open(): UnknownRecord[] {
    const manager = comfyExtensionManager(this.#app, null);
    if (!manager || rawComfyWorkflowStore(manager) !== this.#workflow)
      throw new DesktopSessionRefusal('stale', 'The desktop workflow store was replaced.');
    return requireComfyOpenWorkflows(
      this.#workflow,
      () => new TypeError('Comfy desktop open workflows are malformed.'),
    );
  }

  /**
   * List open workflows whose document Comfy has not read yet: a saved tab restored in the
   * background or opened but still awaiting its file hold neither a tracked graph nor content.
   * They are a normal transient state of Comfy's tab lifecycle, not a capture failure.
   */
  unread(): readonly WorkflowSessionContext[] {
    const snapshot = this.options.sessions.read();
    return snapshot.open.filter(
      (context) =>
        context.sessionId !== snapshot.active?.sessionId &&
        !readable(this.options.adapter.readHostWorkflow(context.sessionId)),
    );
  }

  /** Whether Comfy is itself fetching this workflow's file; a second load would race its change tracker. */
  isBeingRead(context: WorkflowSessionContext): boolean {
    const workflow = this.options.adapter.readHostWorkflow(context.sessionId);
    return isRecord(workflow) && workflow.isLoading === true;
  }

  /** Ask Comfy to read one saved workflow through its own load, without activating the tab or loading its graph. */
  async read(context: WorkflowSessionContext): Promise<void> {
    const workflow = this.options.adapter.readHostWorkflow(context.sessionId);
    if (!isRecord(workflow)) throw new Error('Comfy workflow occurrence is unavailable.');
    await invoke(workflow, 'load');
    if (!readable(workflow))
      throw new Error('Comfy did not provide the workflow document after loading it.');
  }

  /** Compare inactive tracker replacements, saved bytes and metadata without serializing a peer. */
  backgroundState(context: WorkflowSessionContext): readonly unknown[] {
    const workflow = this.options.adapter.readHostWorkflow(context.sessionId);
    if (!isRecord(workflow)) throw new Error('Comfy workflow occurrence is unavailable.');
    const tracker = checkedWorkflowTracker(workflow);
    const view = graphView(comfyTrackedViewport(tracker));
    return [
      workflow,
      tracker,
      tracker && comfyTrackedGraph(tracker),
      comfyTrackedBaseline(tracker),
      workflow.content,
      workflow.originalContent,
      workflow.filename,
      workflow.path,
      workflow.isTemporary,
      workflow.isModified,
      context.title,
      context.path,
      view.x,
      view.y,
      view.scale,
    ];
  }

  /** Capture the active root graph or the explicitly named inactive tracker/content, never a peer's graph. */
  capture(context: WorkflowSessionContext, graphRevision: number): SessionDocument {
    const snapshot = this.options.sessions.read();
    if (snapshot.loading)
      throw new DesktopSessionRefusal(
        'not-committed',
        'Comfy workflow capture requires a committed graph.',
      );
    if (
      !snapshot.open.some(
        (item) => item.sessionId === context.sessionId && item.generation === context.generation,
      )
    )
      throw new DesktopSessionRefusal('stale', 'Comfy workflow capture generation is stale.');
    const workflow = this.options.adapter.readHostWorkflow(context.sessionId);
    if (!isRecord(workflow)) throw new Error('Comfy workflow occurrence is unavailable.');
    const tracker = checkedWorkflowTracker(workflow);
    const active = snapshot.active?.sessionId === context.sessionId;
    const root = comfyApplicationRootGraph(this.#app);
    const graph = active ? invoke(root, 'serialize') : storedComfyWorkflowDocument(workflow);
    if (!isRecord(graph))
      throw new DesktopSessionRefusal(
        'not-committed',
        'Comfy has not read this workflow document yet.',
      );
    const graphJson = encodeGraph(graph);
    const baseline = savedComfyWorkflowBaseline(workflow);
    const baselineGraphJson = baseline === null ? null : encodeGraph(baseline);
    const temporary = workflow.isTemporary === true;
    // A tab keeps the origin even when its tracker is recreated, or the person renames it.
    if (!this.#sourceIdentities.has(workflow))
      this.#sourceIdentities.set(workflow, temporary ? null : text(workflow.path));
    const ds = active
      ? hasComfyApplicationCanvasRecord(this.#app)
        ? comfyCanvasTransform(storedComfyApplicationCanvas(this.#app))
        : null
      : comfyTrackedViewport(tracker);
    const document: SessionDocument = {
      graphJson,
      baselineGraphJson,
      graphRevision,
      path: temporary ? null : text(workflow.path),
      name: text(workflow.filename) ?? context.title,
      temporary,
      dirty: workflow.isModified === true,
      sourceIdentity: this.#sourceIdentities.get(workflow) ?? null,
      view: graphView(ds),
    };
    validateDocument(document);
    return Object.freeze({ ...document, view: Object.freeze(document.view) });
  }

  /**
   * Name the tab Comfy restored for each checkpoint entry: a saved entry by its path, a
   * temporary one by stable graph identity or an exact named document. An entry Comfy did not reopen has
   * no tab and is left out; a tab no entry describes keeps only what Comfy restored. A matched
   * tab keeps the source identity its checkpoint entry recorded.
   */
  match(
    entries: readonly SessionEntry[],
    current: () => boolean,
  ): ReadonlyMap<string, WorkflowSessionContext> {
    for (const entry of entries) validateDocument(entry.document);
    assertCurrent(current);
    if (!this.options.adapter.refresh())
      throw new Error('Comfy restored workflow observation failed.');
    const unclaimed = [...this.#open()];
    const committed = this.options.sessions.read().open;
    const contexts = new Map<string, WorkflowSessionContext>();
    for (const entry of entries) {
      const document = entry.document;
      const previous = this.#matched.get(entry.id);
      if (previous && !unclaimed.includes(previous))
        throw new DesktopSessionRefusal('stale', 'A restored workflow was replaced.');
      const matched = previous ?? matchDocument(unclaimed, document);
      const index = matched ? unclaimed.indexOf(matched) : -1;
      if (index < 0) continue;
      const [workflow] = unclaimed.splice(index, 1);
      const id = workflow ? this.options.adapter.identifyHostWorkflow(workflow) : null;
      const context = id ? committed.find((item) => item.sessionId === id) : undefined;
      if (!workflow || !context) continue;
      this.#matched.set(entry.id, workflow);
      this.#sourceIdentities.set(workflow, document.sourceIdentity);
      contexts.set(entry.id, context);
    }
    return contexts;
  }
}

/** Match a single saved path or a uniquely identified temporary document. */
function matchDocument(
  open: readonly UnknownRecord[],
  document: SessionDocument,
): UnknownRecord | undefined {
  const named = open.filter((workflow) => describes(workflow, document));
  if (!document.temporary) return named.length === 1 ? named[0] : undefined;
  const graph = parseGraph(document.graphJson);
  const workflowId = readComfyWorkflowInputState(graph)?.id;
  if (workflowId && workflowId !== 'workflow-none') {
    const matches = open.filter(
      (workflow) =>
        workflow.isTemporary === true &&
        readComfyWorkflowInputState(storedComfyWorkflowDocument(workflow))?.id === workflowId,
    );
    if (matches.length === 1) return matches[0];
  }
  // Cloned tabs can share a graph id. Compare it only within the recorded name.
  const graphId = text(optionalComfyGraphId(graph));
  if (graphId) {
    const drafts = named.filter((workflow) => {
      const stored = storedComfyWorkflowDocument(workflow);
      return isRecord(stored) && optionalComfyGraphId(stored) === graphId;
    });
    if (drafts.length === 1) return drafts[0];
  }
  const exact = named.filter(
    (workflow) => JSON.stringify(storedComfyWorkflowDocument(workflow)) === document.graphJson,
  );
  return exact.length === 1 ? exact[0] : undefined;
}

/** Whether a Comfy tab is the checkpoint document's: a saved one by path, an unsaved one by name. */
function describes(workflow: UnknownRecord, document: SessionDocument): boolean {
  return document.temporary
    ? workflow.isTemporary === true && text(workflow.filename) === document.name
    : workflow.isTemporary !== true && text(workflow.path) === document.path;
}

/** A workflow exposes its document through a tracked graph or serialized content once Comfy has read it. */
function readable(workflow: unknown): boolean {
  if (!isRecord(workflow)) return false;
  const tracker = comfyWorkflowTracker(workflow);
  return (
    (isRecord(tracker) && isRecord(comfyTrackedGraph(tracker))) ||
    (typeof workflow.content === 'string' && workflow.content.length > 0)
  );
}

/** Call a qualified exposed method with its owning receiver. */
function invoke(owner: unknown, name: string, ...args: readonly unknown[]): unknown {
  if (!isRecord(owner) || typeof owner[name] !== 'function')
    throw new TypeError(`Comfy desktop capability ${name} is unavailable.`);
  return Reflect.apply(owner[name], owner, args);
}

/** Refuse late effects after cancellation or a competing user load. */
function assertCurrent(current: () => boolean): void {
  if (!current())
    throw new DesktopSessionRefusal('cancelled', 'Comfy desktop materialization was superseded.');
}

/** Parse only bounded graph objects, retaining null as explicit unavailable baseline. */
function parseGraph(value: unknown): UnknownRecord | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !sessionGraph(value))
    throw new TypeError('Comfy desktop serialized graph is invalid.');
  const graph: unknown = JSON.parse(value);
  if (!isRecord(graph) || Array.isArray(graph))
    throw new TypeError('Comfy graph must be an object.');
  return graph;
}

/** Preserve Comfy's optional JSON fields while refusing lossy scalar values before serialization. */
function encodeGraph(value: unknown): string {
  if (!isRecord(value) || Array.isArray(value)) throw new TypeError('Comfy graph is unavailable.');
  const encoded = JSON.stringify(value, (key: string, item: unknown): unknown => {
    if (
      !Number.isFinite(utf8Bytes(key)) ||
      (item !== undefined && typeof item !== 'object' && !sessionJsonScalars(item))
    )
      throw new TypeError('Comfy graph contains unsupported snapshot values.');
    return item;
  });
  // validateDocument admits both encoded graphs together after checking their combined size.
  return encoded;
}

/** Preserve exact document spelling; empty paths remain explicit null. */
function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Capture graph-view units through Comfy's own scale/offset surface. */
function graphView(value: unknown): SessionDocument['view'] {
  const ds = isRecord(value) ? value : null;
  const offset = ds?.offset;
  const x = Array.isArray(offset) ? offset[0] : 0;
  const y = Array.isArray(offset) ? offset[1] : 0;
  const scale = ds?.scale ?? 1;
  if (![x, y, scale].every((item) => typeof item === 'number' && Number.isFinite(item)))
    throw new TypeError('Comfy graph view is invalid.');
  if (typeof x !== 'number' || typeof y !== 'number' || typeof scale !== 'number')
    throw new TypeError('Comfy graph view is unavailable.');
  return { x, y, scale };
}

/** Enforce the combined baseline/current budget before graph decoding or host effects. */
function validateDocument(document: SessionDocument): void {
  if (
    !isSessionDocument(document) ||
    utf8Bytes(document.graphJson) + utf8Bytes(document.baselineGraphJson ?? '') >
      SESSION_DOCUMENT_BYTES ||
    utf8Bytes(JSON.stringify(document)) > SESSION_DOCUMENT_BYTES ||
    !sessionGraph(document.graphJson) ||
    (document.baselineGraphJson !== null && !sessionGraph(document.baselineGraphJson))
  )
    throw new TypeError('Comfy desktop document failed snapshot admission.');
}
