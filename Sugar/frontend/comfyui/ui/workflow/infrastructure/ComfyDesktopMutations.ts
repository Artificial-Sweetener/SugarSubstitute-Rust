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
/** Observe the active root and nested graphs without reading their serialized documents. */
import { comfyApplicationRootGraph } from '../../core/ComfyApplicationGraph.js';
import { hasNativeGraphTopology } from '../../graph/ComfyGraphTopology.js';
import { hasNativeNodeSubgraph, nativeNodeSubgraph } from '../../graph/ComfyNodeSubgraph.js';
import { getGraphNodes } from '../../graph/GraphQuery.js';
import { NativeSubgraphChangeObserver } from '../../surface/NativeSubgraphChangeObserver.js';
import { isRecord } from '../../types/common.js';
import type { WorkflowSessionContext } from '../../execution/domain/WorkflowSession.js';

/** Share Comfy's native taps. Only topology changes and tab transitions need a traversal. */
export class ComfyDesktopMutations {
  readonly #observers = new Map<object, NativeSubgraphChangeObserver>();
  #pending: WorkflowSessionContext | null = null;

  constructor(
    private readonly app: unknown,
    private readonly active: () => WorkflowSessionContext | null,
    private readonly edited: (owner: WorkflowSessionContext) => void,
  ) {}

  /** Drop orphaned definitions, including callbacks queued before an active graph replacement. */
  synchronize(): void {
    const root = isRecord(this.app) ? comfyApplicationRootGraph(this.app) : null;
    if (!isRecord(root) || !hasNativeGraphTopology(root))
      throw new TypeError('Comfy graph change observation is unavailable.');
    const attached = new Set<object>();
    const visit = (graph: unknown): void => {
      if (!isRecord(graph) || attached.has(graph)) return;
      attached.add(graph);
      if (!this.#observers.has(graph) && hasNativeGraphTopology(graph)) {
        this.#observers.set(
          graph,
          new NativeSubgraphChangeObserver(
            graph,
            (changes) => {
              if (changes.some((change) => change.kind !== 'change')) this.synchronize();
              this.flush();
            },
            () => {
              const owner = this.active();
              if (!owner) return false;
              this.#pending = owner;
              return true;
            },
          ),
        );
      }
      for (const node of getGraphNodes(graph))
        if (hasNativeNodeSubgraph(node)) visit(nativeNodeSubgraph(node));
    };
    visit(root);
    for (const [graph, observer] of this.#observers)
      if (!attached.has(graph)) {
        this.#observers.delete(graph);
        observer.dispose();
      }
  }

  /** Synchronous Run or capture may arrive before native microtask delivery. */
  flush(): void {
    const owner = this.#pending;
    if (!owner) return;
    this.#pending = null;
    const active = this.active();
    if (active?.sessionId === owner.sessionId && active.generation === owner.generation)
      this.edited(active);
  }

  /** Retire all callbacks before the desktop session releases its bindings. */
  dispose(): void {
    this.#pending = null;
    for (const observer of this.#observers.values()) observer.dispose();
    this.#observers.clear();
  }
}
