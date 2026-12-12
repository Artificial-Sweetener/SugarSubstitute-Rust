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
/** Keep native workflow controls only while their exact graph and session remain reusable. */
import type { MemoryBudgetRegistry, MemoryTier } from '../../core/memory/MemoryBudgetRegistry.js';
import type { WorkflowSessionStore } from '../../execution/application/WorkflowSessionStore.js';
import type { WorkflowMasonryView } from './WorkflowMasonryView.js';

export interface MasonryRetention {
  readonly memory: MemoryBudgetRegistry;
  readonly sessions: Pick<WorkflowSessionStore, 'read' | 'subscribe'>;
  graph(): unknown;
}

interface Binding {
  id: string;
  generation: number;
  graph: unknown;
  version: unknown;
  topology: string;
  nodes: readonly unknown[];
}

interface Entry {
  binding: Binding;
  view: WorkflowMasonryView;
  touched: number;
  bytes: number;
}

/** A graph object and its configuration generation identify an open document. */
function version(graph: unknown): unknown {
  return graph && typeof graph === 'object' && '_version' in graph ? graph._version : null;
}

/** Estimate retained native DOM and control storage from the actual mounted subtree. */
function cost(view: WorkflowMasonryView): number {
  let bytes = 0;
  const walker = view.element.ownerDocument.createTreeWalker(view.element);
  do {
    const node = walker.currentNode;
    bytes += 192 + (node.nodeValue?.length ?? 0) * 2;
    if (node.nodeType === 1) {
      const element = node as Element;
      for (const attribute of Array.from(element.attributes))
        bytes += 64 + 2 * (attribute.name.length + attribute.value.length);
      // Five 96-card workflows measured 27 MB of live heap for four parked
      // trees. Allow 28 KiB per card for Vue bindings beyond the DOM walk.
      if (element.hasAttribute('data-masonry-card')) bytes += 28 * 1024;
    }
  } while (walker.nextNode());
  return bytes;
}

/** Charge the mounted surface as pinned and its detached siblings as rebuildable. */
export class RetainedMasonryViews {
  readonly id = 'workflow.masonry';
  readonly #parked = new Map<string, Entry>();
  readonly #stop: () => void;
  readonly #unregister: () => void;
  #active: Entry | null = null;
  constructor(private readonly owner: MasonryRetention) {
    this.#unregister = owner.memory.register(this);
    this.#stop = owner.sessions.subscribe(({ open }) => {
      for (const [id, entry] of this.#parked) {
        if (
          !open.some(
            (context) =>
              context.sessionId === id && context.generation === entry.binding.generation,
          )
        )
          this.#drop(id);
      }
      this.owner.memory.reconcile();
    });
  }
  /** Take only the controls bound to this exact revision and node membership. */
  take(topology: string, nodes: readonly unknown[]): WorkflowMasonryView | null {
    const active = this.owner.sessions.read().active;
    if (!active) return null;
    const entry = this.#parked.get(active.sessionId);
    if (!entry) return null;
    this.#parked.delete(active.sessionId);
    const binding = entry.binding;
    const graph = this.owner.graph();
    if (
      binding.graph !== graph ||
      binding.version !== version(graph) ||
      binding.generation !== active.generation ||
      binding.topology !== topology ||
      binding.nodes.length !== nodes.length ||
      nodes.some((node, i) => node !== binding.nodes[i])
    ) {
      entry.view.dispose();
      this.owner.memory.reconcile();
      return null;
    }
    this.#active = entry;
    return entry.view;
  }
  /** Record the actual view after its initial mount or membership change. */
  mounted(view: WorkflowMasonryView, topology: string, nodes: readonly unknown[]): void {
    const active = this.owner.sessions.read().active;
    if (!active) return;
    const graph = this.owner.graph();
    this.#active = {
      binding: {
        id: active.sessionId,
        generation: active.generation,
        graph,
        version: version(graph),
        topology,
        nodes,
      },
      view,
      touched: this.owner.memory.stamp(),
      bytes: cost(view),
    };
    this.owner.memory.reconcile();
  }
  /** An unfinished or closed document never becomes a return candidate. */
  release(view: WorkflowMasonryView, retain: boolean): boolean {
    const entry = this.#active;
    this.#active = null;
    if (
      entry &&
      entry.view === view &&
      retain &&
      this.owner.sessions
        .read()
        .open.some(
          (context) =>
            context.sessionId === entry.binding.id &&
            context.generation === entry.binding.generation,
        )
    ) {
      this.#drop(entry.binding.id);
      entry.touched = this.owner.memory.stamp();
      entry.bytes = cost(view);
      view.park();
      this.#parked.set(entry.binding.id, entry);
      this.owner.memory.reconcile();
      return true;
    }
    this.owner.memory.reconcile();
    return false;
  }
  /** Sum one charge per surface including the mounted one. */
  bytes(): number {
    let total = this.#active?.bytes ?? 0;
    for (const entry of this.#parked.values()) total += entry.bytes;
    return total;
  }
  /** Parked card trees require a full native mount to rebuild. */
  oldestEvictable(tier: MemoryTier): number | null {
    return tier === 3 ? (this.#parked.values().next().value?.touched ?? null) : null;
  }
  /** Release the oldest tree before the registry compares the remaining consumers. */
  evict(_target: number, tier: MemoryTier): number {
    const oldest = this.#parked.values().next().value;
    if (tier !== 3 || !oldest) return 0;
    this.#drop(oldest.binding.id);
    return oldest.bytes;
  }
  #drop(id: string): void {
    const entry = this.#parked.get(id);
    this.#parked.delete(id);
    entry?.view.dispose();
  }
  /** Invalidate parked controls on renderer replacement. */
  clear(): void {
    for (const id of this.#parked.keys()) this.#drop(id);
    this.owner.memory.reconcile();
  }
  /** Release subscriptions after the active surface leaves. */
  dispose(): void {
    this.#stop();
    this.clear();
    this.#unregister();
  }
}
