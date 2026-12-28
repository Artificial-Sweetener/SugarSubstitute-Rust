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
/** Adapt Comfy's mounted workflow action surface without reimplementing workflow policies. */
import {
  rawComfyCommandService,
  hasComfyCommandExecutor,
  rawComfyCommandExecutor,
} from '../../core/ComfyCommandService.js';
import { captureComfyStoreSubscription } from '../../core/ComfyStoreSubscription.js';
import { openSerializedComfyWorkflow } from '../../core/ComfyWorkflowOpening.js';
import { storedComfyWorkflowDocument } from '../../core/ComfyTrackedDocument.js';
import { checkedComfyDocumentRoot } from '../../core/ComfyApplicationGraph.js';
import { comfyExtensionManager } from '../../core/ComfyExtensionManager.js';
import {
  activeComfyWorkflow,
  requireComfyOpenWorkflows,
  requireComfyWorkflowReorder,
  hasComfyWorkflowStore,
  rawComfyWorkflowStore,
} from '../../core/ComfyWorkflowStore.js';
import { isRecord, type UnknownRecord } from '../../types/common.js';
import type { WorkflowSessionContext } from '../../execution/domain/WorkflowSession.js';
import type { WorkflowSessionId } from '../../execution/domain/ExecutionIdentity.js';
import type { ContextMenuEntry } from '../../menus/ContextMenu.js';
import { ComfyWorkflowRename, type WorkflowRenamePrompt } from './ComfyWorkflowRename.js';
import { ComfyWorkflowTabMenuAdapter } from './ComfyWorkflowTabMenuAdapter.js';
import type { ClosedWorkflow } from './ClosedWorkflowHistory.js';

export interface FrameWorkflowTab {
  readonly id: WorkflowSessionId;
  readonly title: string;
  readonly modified: boolean;
  readonly selected: boolean;
}

/**
 * Activate a native workflow tab through the control Comfy itself listens on: the toggle button
 * that wraps the tab before Comfy 1.57, and from 1.57 the tab trigger inside it, which activates
 * on a primary press rather than a click.
 */
export function activateComfyWorkflowTab(tab: HTMLElement): void {
  const toggle = tab.closest<HTMLElement>('button');
  if (toggle) {
    toggle.click();
    return;
  }
  const trigger = tab.querySelector<HTMLElement>('[role="tab"]');
  const MouseEventType = tab.ownerDocument.defaultView?.MouseEvent;
  if (!trigger || !MouseEventType)
    throw new Error('Comfy workflow activation control is unavailable.');
  trigger.dispatchEvent(
    new MouseEventType('mousedown', { button: 0, bubbles: true, cancelable: true }),
  );
}
/** Keep external component compatibility isolated from the Fluent view and session identity owner. */
export class ComfyFrameWorkflowAdapter {
  readonly #app: UnknownRecord;
  readonly #manager: UnknownRecord;
  readonly #workflow: UnknownRecord;
  readonly #menus: ComfyWorkflowTabMenuAdapter;
  readonly #rename: ComfyWorkflowRename;

  /** Validate the public store and retain the existing native tab component as its action port. */
  constructor(
    app: unknown,
    private readonly native: HTMLElement,
    promptRename: WorkflowRenamePrompt,
    private readonly readHostWorkflow: (id: WorkflowSessionId) => unknown,
  ) {
    const manager = comfyExtensionManager(app, null);
    if (!manager || !hasComfyWorkflowStore(manager))
      throw new Error('Comfy workflow controls are unavailable.');
    this.#app = isRecord(app) ? app : {};
    this.#manager = manager;
    this.#workflow = rawComfyWorkflowStore(manager);
    this.#menus = new ComfyWorkflowTabMenuAdapter(native.ownerDocument);
    this.#rename = new ComfyWorkflowRename(this.#workflow, () => this.#open(), promptRename);
  }

  /** Project only host-owned labels, order and dirty state onto existing session identities. */
  read(sessions: readonly WorkflowSessionContext[]): readonly FrameWorkflowTab[] {
    return this.#open().flatMap((workflow) => {
      const session = sessions.find(
        (candidate) => this.readHostWorkflow(candidate.sessionId) === workflow,
      );
      return session
        ? [
            {
              id: session.sessionId,
              title: session.title,
              modified: workflow.isModified === true,
              selected: workflow === activeComfyWorkflow(this.#workflow),
            },
          ]
        : [];
    });
  }

  /** Every open workflow in the host's own order, as the host's own objects. */
  openTabs(): readonly unknown[] {
    return this.#open();
  }

  /** Delegate activation to the same native handler Comfy uses for its visible tab. */
  activate(id: WorkflowSessionId, sessions: readonly WorkflowSessionContext[]): void {
    activateComfyWorkflowTab(this.#nativeTab(id, sessions));
  }

  /** Delegate middle-click close to Comfy's confirmation and replacement-workflow service. */
  close(id: WorkflowSessionId, sessions: readonly WorkflowSessionContext[]): void {
    const tab = this.#nativeTab(id, sessions);
    const MouseEventType = this.native.ownerDocument.defaultView?.MouseEvent;
    if (!MouseEventType) throw new Error('Comfy workflow close event is unavailable.');
    // Vue compiles WorkflowTab @click.middle to mouseup; click opens its hover preview instead.
    tab.dispatchEvent(
      new MouseEventType('mouseup', { button: 1, bubbles: true, cancelable: true }),
    );
  }

  /**
   * Capture the requested workflow or all potential targets of a bulk command, keyed by the host's own
   * workflow object, so whichever of them the host closes can be opened again.
   *
   * A tab Comfy restored in the background holds no document until Comfy reads it. Such a
   * workflow is read first through Comfy's own load, which neither activates the tab nor loads
   * its graph, because closing it unread would discard a workflow nobody could bring back. One
   * that cannot be read, such as one whose file is gone, is named to `unreadable` and left out:
   * there is nothing of it to bring back, and it must not keep a tab from closing.
   */
  async snapshots(
    sessions: readonly WorkflowSessionContext[],
    unreadable: (error: unknown) => void,
    target?: WorkflowSessionId,
  ): Promise<ReadonlyMap<object, ClosedWorkflow>> {
    const captured = new Map<object, ClosedWorkflow>();
    const selected = sessions.find((session) => session.sessionId === target);
    for (const workflow of this.#open()) {
      if (target && (!selected || workflow !== this.readHostWorkflow(target))) continue;
      const graph = await this.#read(workflow).catch(unreadable);
      if (!isRecord(graph)) continue;
      const session = sessions.find(
        (candidate) => this.readHostWorkflow(candidate.sessionId) === workflow,
      );
      const named = typeof workflow.filename === 'string' ? workflow.filename : 'Workflow';
      captured.set(workflow, {
        title: session?.title ?? named,
        graphJson: JSON.stringify(graph),
      });
    }
    return captured;
  }

  /** One workflow's document, read through Comfy's own load where Comfy has yet to read it. */
  async #read(workflow: UnknownRecord): Promise<unknown> {
    const graph = this.#document(workflow);
    if (isRecord(graph) || workflow.isLoading === true || typeof workflow.load !== 'function')
      return graph;
    await workflow.load();
    return this.#document(workflow);
  }

  /** The host's open workflow objects, for comparing against an earlier capture. */
  opened(): ReadonlySet<object> {
    return new Set(this.#open());
  }

  /** Open a closed workflow again in a new tab through Comfy's own graph loading. */
  async reopen(record: ClosedWorkflow): Promise<void> {
    const graph: unknown = JSON.parse(record.graphJson);
    await openSerializedComfyWorkflow(this.#app, graph, record.title);
  }

  /** Project the retained native tab's complete action model without changing the active workflow. */
  async menu(
    id: WorkflowSessionId,
    sessions: readonly WorkflowSessionContext[],
    report: (error: unknown) => void,
  ): Promise<readonly ContextMenuEntry[]> {
    const tab = this.#nativeTab(id, sessions);
    const workflow = this.readHostWorkflow(id);
    if (!isRecord(workflow)) throw new Error('The workflow is no longer open.');
    const before = this.#open().slice();
    const current = (): boolean => {
      const open = this.#open();
      return (
        this.readHostWorkflow(id) === workflow &&
        before.length === open.length &&
        before.every((item, index) => item === open[index]) &&
        this.#nativeTab(id, sessions) === tab
      );
    };
    const entries = await this.#menus.read(tab, workflow, report, current);
    if (!current()) throw new Error('The workflow changed. Reopen its menu.');
    if (!this.#rename.available(workflow)) return entries;
    return entries.map((entry) =>
      entry.attributes?.['data-sc-native-tab-action'] === 'rename'
        ? {
            ...entry,
            disabled: false,
            select: () => {
              if (!current()) throw new Error('The workflow changed. Reopen its menu.');
              void this.#rename.rename(workflow).catch(report);
            },
          }
        : entry,
    );
  }

  /** Insert only the dropped file's new workflow before the original neighbor. */
  placement(index: number): (workflow: object) => void {
    const before = this.#open().slice();
    const anchor = before[index];
    return (workflow) => {
      if (!anchor || before.some((item) => item === workflow)) return;
      const open = this.#open();
      const from = open.findIndex((item) => item === workflow);
      const at = open.indexOf(anchor);
      if (from < 0 || at < 0) return;
      const to = from < at ? at - 1 : at;
      if (from !== to) this.reorder(from, to);
    };
  }

  /** Reorder through the host store without mutating workflow contents or session identities. */
  reorder(from: number, to: number): void {
    const action = requireComfyWorkflowReorder(
      this.#workflow,
      () => new Error('Comfy workflow ordering is unavailable.'),
    );
    action.call(this.#workflow, from, to);
  }

  /** Dispatch an existing Comfy command while retaining its native policy and error handling. */
  async command(id: string): Promise<void> {
    const commands = rawComfyCommandService(this.#manager);
    if (!isRecord(commands) || !hasComfyCommandExecutor(commands))
      throw new Error('Comfy commands are unavailable.');
    await rawComfyCommandExecutor(commands).call(commands, id);
  }

  /** Subscribe only to the workflow store, independently of graph discovery and popup mounts. */
  subscribe(listener: () => void): () => void {
    const action = captureComfyStoreSubscription(this.#workflow);
    if (!action) throw new Error('Comfy workflow observation is unavailable.');
    const stop: unknown = action(listener, 'post');
    if (typeof stop !== 'function') throw new Error('Comfy workflow teardown is unavailable.');
    return () => {
      stop();
    };
  }

  /** Fail closed if the native action surface no longer matches the public ordered workflows. */
  #nativeTab(id: WorkflowSessionId, sessions: readonly WorkflowSessionContext[]): HTMLElement {
    const session = sessions.find((candidate) => candidate.sessionId === id);
    const open = this.#open();
    const target = this.readHostWorkflow(id);
    const index = open.findIndex(
      (workflow) => workflow === target && workflow.path === session?.path,
    );
    const tabs = this.native.querySelectorAll<HTMLElement>('.workflow-tab');
    const tab = tabs.item(index);
    const label = tab?.querySelector('.workflow-label')?.textContent?.trim();
    if (!session || index < 0 || tabs.length !== open.length || !tab || label !== session.title)
      throw new Error('Comfy workflow action surface changed; retry after tabs finish updating.');
    return tab;
  }

  /** Read one workflow's current document: the live graph when shown, else its tracked state. */
  #document(workflow: UnknownRecord): unknown {
    if (workflow === activeComfyWorkflow(this.#workflow)) {
      const root = checkedComfyDocumentRoot(this.#app);
      if (isRecord(root) && typeof root.serialize === 'function') return root.serialize();
    }
    return storedComfyWorkflowDocument(workflow);
  }

  /** Narrow the dynamic host collection before exposing any workflow facts. */
  #open(): readonly UnknownRecord[] {
    if (
      comfyExtensionManager(this.#app, null) !== this.#manager ||
      rawComfyWorkflowStore(this.#manager) !== this.#workflow
    )
      throw new Error('Comfy workflow controls were replaced.');
    return requireComfyOpenWorkflows(
      this.#workflow,
      () => new Error('Comfy open workflows are malformed.'),
    );
  }
}
