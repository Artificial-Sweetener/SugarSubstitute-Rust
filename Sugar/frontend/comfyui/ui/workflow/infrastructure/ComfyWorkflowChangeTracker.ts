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
/** Own every SugarCubes contact with Comfy's workflow change tracker. */
import {
  COMFY_GRAPH_EXTRA,
  comfyGraphExtra,
  setComfyGraphExtra,
} from '../../graph/ComfyGraphExtra.js';
import { keyClaimed } from '../../core/ClaimedKeys.js';
import {
  comfyStepRecorder,
  prepareHistoryHook,
  type Notification,
} from '../../core/ComfyHistoryHook.js';
import {
  comfyTrackedGraph,
  parseComfyWorkflowDocument,
  setComfyTrackedBaseline,
  setComfyTrackedGraph,
} from '../../core/ComfyTrackedDocument.js';
import { checkedWorkflowTracker } from '../../core/ComfyTrackedWorkflow.js';
import { comfyApplicationRootGraph } from '../../core/ComfyApplicationGraph.js';
import { announceComfyGraphEdit } from '../../graph/ComfyGraphHistory.js';
import { optionalComfyGraphSnapshot } from '../../graph/ComfyGraphSerialization.js';
import { comfyExtensionManager } from '../../core/ComfyExtensionManager.js';
import { activeComfyWorkflowOr, comfyWorkflowStoreOr } from '../../core/ComfyWorkflowStore.js';
import { isRecord, type UnknownRecord } from '../../types/common.js';
import type { ComfyGraph } from '../../types/graph.js';
import { WORKFLOW_VIEW_EXTRA, type WorkflowViewKind } from './ComfyWorkflowViewDocument.js';

/**
 * Own SugarCubes' contact with Comfy's workflow change tracker: shortcuts another surface claimed
 * stay out of workflow history, a restored step stays the step it was, and the view a workflow
 * records is written without becoming a step in that history.
 *
 * Comfy listens for keys on the window in the capture phase, before any surface inside the
 * document, and walks workflow history a frame later whatever that surface did with the key. A
 * surface with its own history, such as the editing canvas, claims the key; without this adapter
 * the workflow would then be rolled back as well, reloading the graph underneath the surface. The
 * adapter wraps the history owner's shortcut entry point once per tracker class so a claimed
 * shortcut is reported as handled and changes nothing.
 *
 * Comfy 0.29 also takes the stored copy as the current one after undo or redo, though loading it
 * completed the graph: it gives the nodes inside a newly placed Cube their order and size. The
 * next click would find that difference, record it as an edit and drop every step that could be
 * redone. The graph as it was loaded is therefore taken as the restored step.
 */
export class ComfyWorkflowChangeTracker {
  readonly #wrapped = new Map<UnknownRecord, () => void>();
  #active = false;
  #reported = false;
  #viewReported = false;

  /** Borrow the host app and window; `report` receives a host that no longer fits. */
  constructor(
    private readonly app: unknown,
    private readonly window: Window,
    private readonly report: (error: unknown) => void,
  ) {}

  /** Start guarding; the tracker is adopted lazily because workflows open after setup. */
  install(): void {
    if (this.#active) return;
    this.#active = true;
    // Comfy's own listener is registered first, and defers its history walk to the next frame,
    // so adopting the active tracker here always precedes that walk.
    // A press is adopted as well, because a menu command walks history without a key.
    for (const type of ['keydown', 'pointerdown'])
      this.window.addEventListener(type, this.#adopt, true);
  }

  /** Restore every tracker class this adapter wrapped. */
  dispose(): void {
    if (!this.#active) return;
    this.#active = false;
    for (const type of ['keydown', 'pointerdown'])
      this.window.removeEventListener(type, this.#adopt, true);
    for (const release of [...this.#wrapped.values()].reverse()) {
      try {
        release();
      } catch (error) {
        this.report(error);
      }
    }
    this.#wrapped.clear();
  }

  /** Keep a secondary recovery failure separate from the original extension error. */
  reportCleanupFailure(error: unknown): void {
    this.report(error);
  }

  readonly #adopt = (): void => {
    const prototype = this.#trackerClass();
    if (!prototype || this.#wrapped.has(prototype)) return;
    const releases: (() => void)[] = [];
    let installed = true;
    const wrap = (
      key: 'undoRedo' | 'undo' | 'redo',
      around: (original: Notification) => Notification,
    ): boolean => {
      const hook = prepareHistoryHook(prototype, key);
      const { original } = hook;
      if (!original) return false;
      const wrapped = around(original);
      releases.push(
        hook.install(function (this: unknown, ...args: unknown[]): unknown {
          return (installed ? wrapped : original).apply(this, args);
        }),
      );
      return true;
    };
    const release = (): void => {
      installed = false;
      for (const undo of releases.splice(0).reverse()) undo();
    };
    const settle = this.#settleRestored;
    const settled = (from: 'undoQueue' | 'redoQueue') => (original: Notification) =>
      function (this: unknown, ...args: unknown[]): unknown {
        const queue = isRecord(this) ? this[from] : null;
        const stored: unknown = Array.isArray(queue) ? queue.at(-1) : undefined;
        const walk = original.apply(this, args);
        if (!isRecord(stored) || !(walk instanceof Promise)) return walk;
        return walk.then((result: unknown) => {
          settle(this, stored);
          return result;
        });
      };
    try {
      const guarded = wrap(
        'undoRedo',
        (original) =>
          function (this: unknown, ...args: unknown[]): unknown {
            return keyClaimed(args[0]) ? Promise.resolve(true) : original.apply(this, args);
          },
      );
      if (!guarded) {
        if (!this.#reported)
          this.report(new TypeError('Comfy workflow history shortcuts are unavailable.'));
        this.#reported = true;
        return;
      }
      wrap('undo', settled('undoQueue'));
      wrap('redo', settled('redoQueue'));
      this.#wrapped.set(prototype, release);
    } catch (error) {
      release();
      if (!this.#reported) this.report(error);
      this.#reported = true;
    }
  };

  /** Take the graph Comfy loaded for a stored step as that step, where Comfy kept the stored copy. */
  readonly #settleRestored = (tracker: unknown, stored: UnknownRecord): void => {
    const workflow = this.#workflow();
    if (!workflow || checkedWorkflowTracker(workflow) !== tracker || !isRecord(tracker)) return;
    if (comfyTrackedGraph(tracker) === stored) this.#take(tracker, workflow.isModified === true);
  };

  /**
   * Record in the active workflow which view it is showing, without an undo step.
   *
   * Comfy's undo reloads a stored copy of the workflow, and its unsaved mark compares the copy it
   * opened with the current one. The view is written into the live graph, the current copy and
   * every stored undo and redo copy, so no step is recorded, undoing other edits keeps the view,
   * and the workflow shows unsaved until it is saved. Returns false, reported once, when the
   * tracker no longer has that shape; the view is then kept only for this session.
   */
  recordView(view: WorkflowViewKind): boolean {
    const tracker = this.#tracker();
    const graph = isRecord(this.app) ? comfyApplicationRootGraph(this.app) : null;
    const queues = tracker ? [tracker.undoQueue, tracker.redoQueue] : [];
    if (
      !tracker ||
      !isRecord(graph) ||
      !isRecord(comfyTrackedGraph(tracker)) ||
      !queues.every(Array.isArray) ||
      typeof tracker.updateModified !== 'function'
    ) {
      if (!this.#viewReported)
        this.report(new TypeError('Comfy workflow view recording is unavailable.'));
      this.#viewReported = true;
      return false;
    }
    const viewed = (extra: unknown): UnknownRecord => ({
      ...(isRecord(extra) ? extra : {}),
      [WORKFLOW_VIEW_EXTRA]: view,
    });
    // Stored copies are replaced, never changed in place: on a workflow with no edits Comfy's
    // opened copy is the very object it holds as current, and it must keep its own view.
    const copy = (state: unknown): unknown =>
      isRecord(state) ? { ...state, [COMFY_GRAPH_EXTRA]: viewed(comfyGraphExtra(state)) } : state;
    setComfyGraphExtra(graph, viewed(comfyGraphExtra(graph)));
    setComfyTrackedGraph(tracker, copy(comfyTrackedGraph(tracker)));
    for (const queue of queues as unknown[][])
      for (const [index, state] of queue.entries()) queue[index] = copy(state);
    Reflect.apply(tracker.updateModified, tracker, []);
    return true;
  }

  /**
   * Write what a loaded workflow takes up by itself, such as its restored input pictures, into the
   * workflow as Comfy loaded it. It is nobody's edit: undo has no step for it, and a workflow with
   * nothing unsaved stays that way. An edit made before it is recorded first, as its own step;
   * one that is still open records this with it when it ends.
   */
  amend(edited: UnknownRecord | null | undefined, write: () => void): void {
    const workflow = this.#workflow();
    const tracker = checkedWorkflowTracker(workflow);
    const recordStep = tracker && comfyStepRecorder(tracker);
    if (
      !workflow ||
      !recordStep ||
      !this.#graph() ||
      typeof tracker.updateModified !== 'function'
    ) {
      write();
      return;
    }
    recordStep();
    const unsaved = workflow.isModified === true;
    write();
    if (this.#take(tracker, unsaved)) announceComfyGraphEdit(edited);
  }

  /**
   * Take the shown graph as the workflow's recorded state, without a step. A workflow with nothing
   * unsaved stays that way.
   */
  #take(tracker: UnknownRecord, unsaved: boolean): boolean {
    const graph = this.#graph();
    const document =
      graph && parseComfyWorkflowDocument(JSON.stringify(optionalComfyGraphSnapshot(graph)));
    if (!document || typeof tracker.updateModified !== 'function') return false;
    setComfyTrackedGraph(tracker, document);
    if (!unsaved) setComfyTrackedBaseline(tracker, document);
    Reflect.apply(tracker.updateModified, tracker, []);
    return true;
  }

  /** The root graph of the workflow shown. */
  #graph(): ComfyGraph | null {
    return isRecord(this.app) ? (comfyApplicationRootGraph(this.app) as ComfyGraph | null) : null;
  }

  /** The workflow whose graph is shown. */
  #workflow(): UnknownRecord | null {
    const manager = comfyExtensionManager(this.app, null);
    const store = manager ? comfyWorkflowStoreOr(manager, null) : null;
    const workflow: unknown = store ? activeComfyWorkflowOr(store, null) : null;
    return isRecord(workflow) ? workflow : null;
  }

  /** The active workflow's history owner. */
  #tracker(): UnknownRecord | null {
    return checkedWorkflowTracker(this.#workflow());
  }

  /** The class of the active workflow's history owner, shared by every open workflow. */
  #trackerClass(): UnknownRecord | null {
    const tracker = this.#tracker();
    const prototype: unknown = tracker ? Object.getPrototypeOf(tracker) : null;
    return isRecord(prototype) && prototype !== Object.prototype ? prototype : null;
  }
}
