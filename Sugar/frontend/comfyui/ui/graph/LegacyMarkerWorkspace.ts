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
/** Scope marker-only compatibility to live graphs that still contain legacy authoring objects. */
import { getGraphGroups, getGraphNodes } from './GraphQuery.js';
import { getGroupSugarcubes } from './GroupMetadata.js';
import { isCubeMarkerType } from './CubeMarkers.js';
import { InstanceManager } from './InstanceManager.js';
import { DirtyManager } from './DirtyManager.js';
import type { ComfyGraph } from '../types/graph.js';

/** Recognize supported raw host markers and managed groups before invoking their readers. */
export function hasLegacyMarkers(graph: ComfyGraph): boolean {
  return (
    getGraphNodes(graph).some(isCubeMarkerType) ||
    getGraphGroups(graph).some((group) => getGroupSugarcubes(group)?.managed)
  );
}

interface MarkerOwners {
  readonly graph: ComfyGraph;
  readonly instances: InstanceManager;
  readonly dirty: DirtyManager;
}

/** Native workflows never activate group reconciliation, marker snapshots or their event listeners. */
export class LegacyMarkerWorkspace {
  #active: MarkerOwners | null = null;

  constructor(
    private readonly options: ConstructorParameters<typeof DirtyManager>[0] &
      ConstructorParameters<typeof InstanceManager>[0],
    /** The root graph Comfy presents now. */
    private readonly presented: () => ComfyGraph | null,
  ) {}

  /**
   * Detect direct marker creation, including markers pasted after graph configuration.
   *
   * A request can arrive late from a graph Comfy no longer presents, such as the previous workflow.
   * While the owners serve the presented graph, such a request reaches nothing and leaves them in
   * place; any other graph a caller names is served as before.
   */
  forGraph(graph: ComfyGraph | null | undefined): MarkerOwners | null {
    if (!graph) return null;
    const active = this.#active;
    if (active && active.graph !== graph && active.graph === this.presented()) return null;
    const present = hasLegacyMarkers(graph);
    if (!present) {
      if (this.#active?.graph === graph) this.dispose();
      return null;
    }
    if (this.#active?.graph === graph) return this.#active;
    this.dispose();
    const dirty = new DirtyManager(this.options);
    const instances = new InstanceManager({
      ...this.options,
      requestDirtyRefresh: (options) => dirty.requestRefresh(options),
    });
    dirty.setup();
    this.#active = { graph, dirty, instances };
    return this.#active;
  }

  /** Retire pending work when the host replaces the current workflow. */
  dispose(): void {
    this.#active?.dirty.dispose();
    this.#active?.instances.dispose();
    this.#active = null;
  }
}
