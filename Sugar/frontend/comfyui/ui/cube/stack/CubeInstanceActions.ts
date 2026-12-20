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
/** Own graph-local Cube instance changes through the native history and catalog boundaries. */
import {
  comfyNodeTitle,
  setComfyNodeTitle,
  restoreComfyNodeTitle,
} from '../../graph/ComfyNodeTitle.js';
import {
  comfyNodeMode,
  setComfyNodeMode,
  comfyExecutionMode,
} from '../../graph/ComfyNodeExecutionMode.js';
import {
  cubeOutputEnabled,
  cubeOutputKeys,
  type CubeOutputChoice,
} from '../execution/CubeOutputChoices.js';
import { establishedComfyNodeProperties } from '../../graph/ComfyNodeProperties.js';
import { comfyNodeId, setComfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import { nativeNodeSubgraph } from '../../graph/ComfyNodeSubgraph.js';
import { isCubeNode, requireCubeIdentity, type CubeNode } from '../node/ComfyCubeNodeFactory.js';
import type { CubeNodeCatalog } from '../node/CubeNodeCatalog.js';
import type { ComfyCubeRootMutationAdapter } from '../ComfyCubeRootMutationAdapter.js';
import type { ComfyCubeHistory } from '../ComfyCubeHistoryAdapter.js';
import type { ComfyCubePlacementRuntime } from '../placement/ComfyCubePlacementRuntime.js';
import type { CubeChainService } from '../chain/CubeChainService.js';
import {
  captureNativeCubeConnections,
  restoreNativeCubeConnections,
} from '../graph/NativeCubeConnections.js';

interface InstanceActionOptions {
  readonly nodes: CubeNodeCatalog;
  readonly graph: Pick<
    ComfyCubeRootMutationAdapter,
    'assertReversibleTopology' | 'add' | 'remove' | 'releaseDefinitions' | 'getNodeById' | 'getLink'
  >;
  readonly history: ComfyCubeHistory;
  readonly scope: Pick<ComfyCubePlacementRuntime['graphScope'], 'assertCurrentRoot'>;
  readonly chain: Pick<CubeChainService, 'append'>;
  createId(): string;
}

/** Keep definition identity intact while applying undoable changes to one live workflow instance. */
export class CubeInstanceActions {
  readonly #options: InstanceActionOptions;
  /** Bind one graph lifetime and its authoritative mutation collaborators. */
  constructor(options: InstanceActionOptions) {
    this.#options = options;
  }

  /** Reject stale menu targets before accepting synchronous or delayed user intent. */
  require(instanceId: string): CubeNode {
    this.#options.scope.assertCurrentRoot('edited');
    const node = this.#options.nodes.get(instanceId);
    if (!node || this.#options.graph.getNodeById(comfyNodeId(node)) !== node)
      throw new Error('The Cube is no longer in the current workflow.');
    return node;
  }

  /** Change the instance label without renaming the shared definition or saved Cube. */
  rename(instanceId: string, requested: string): void {
    const node = this.require(instanceId);
    const title = requested.trim();
    if (!title) throw new Error('Cube name is required.');
    if (comfyNodeTitle(node) === title) return;
    const previous = comfyNodeTitle(node);
    const identity = requireCubeIdentity(node);
    const alias = identity.instance_alias;
    this.#change(
      node,
      () => {
        setComfyNodeTitle(node, title);
        identity.instance_alias = title;
      },
      () => {
        restoreComfyNodeTitle(node, previous);
        identity.instance_alias = alias;
      },
    );
  }

  /** Toggle native bypass while restoring an existing muted mode when bypass is removed. */
  toggleBypass(instanceId: string): void {
    const node = this.require(instanceId);
    const mode = comfyNodeMode(node);
    const prior = establishedComfyNodeProperties(node).sugarcubes_before_bypass_mode;
    this.#change(
      node,
      () => {
        if (mode === comfyExecutionMode.bypass) {
          setComfyNodeMode(
            node,
            prior === comfyExecutionMode.never
              ? comfyExecutionMode.never
              : comfyExecutionMode.always,
          );
          delete establishedComfyNodeProperties(node).sugarcubes_before_bypass_mode;
        } else {
          establishedComfyNodeProperties(node).sugarcubes_before_bypass_mode =
            mode ?? comfyExecutionMode.always;
          setComfyNodeMode(node, comfyExecutionMode.bypass);
        }
      },
      () => {
        setComfyNodeMode(node, mode);
        if (prior === undefined)
          delete establishedComfyNodeProperties(node).sugarcubes_before_bypass_mode;
        else establishedComfyNodeProperties(node).sugarcubes_before_bypass_mode = prior;
      },
    );
  }

  /** Persist the workflow-local output policy consumed by the execution sink owner. */
  toggleOutputPersistence(instanceId: string): void {
    this.#toggleOutput(instanceId, 'save');
  }

  /** Change optional history publication without changing persistence or graph connections. */
  toggleOutputPublication(instanceId: string): void {
    this.#toggleOutput(instanceId, 'publish');
  }

  /** Keep each instance flag and its prior absence within one undo step. */
  #toggleOutput(instanceId: string, choice: CubeOutputChoice): void {
    const key = cubeOutputKeys[choice];
    const node = this.require(instanceId);
    const properties = establishedComfyNodeProperties(node);
    const prior = properties[key];
    const next = !cubeOutputEnabled(properties, choice);
    this.#change(
      node,
      () => {
        properties[key] = next;
      },
      () => {
        if (prior === undefined) Reflect.deleteProperty(properties, key);
        else properties[key] = prior;
      },
    );
  }

  /** Clone native instance values with independent identity and add it at the end of the stack. */
  duplicate(instanceId: string): CubeNode {
    const source = this.require(instanceId);
    if (typeof source.clone !== 'function') throw new Error('Native Cube cloning is unavailable.');
    const clone: unknown = source.clone();
    if (
      !isCubeNode(clone) ||
      clone === source ||
      establishedComfyNodeProperties(clone) === establishedComfyNodeProperties(source) ||
      requireCubeIdentity(clone) === requireCubeIdentity(source)
    )
      throw new Error('Comfy returned an invalid Cube clone.');
    const id = this.#options.createId().trim();
    if (!id || this.#options.nodes.get(id) || this.#options.graph.getNodeById(id))
      throw new Error('Could not allocate a fresh Cube instance identity.');
    setComfyNodeId(clone, id);
    requireCubeIdentity(clone).instance_id = id;
    const title = this.#duplicateTitle(comfyNodeTitle(source) ?? nativeNodeSubgraph(source).name);
    setComfyNodeTitle(clone, title);
    requireCubeIdentity(clone).instance_alias = title;
    this.#options.chain.append(clone);
    return clone;
  }

  /** Remove this instance directly and compensate native connections if the host rejects removal. */
  remove(instanceId: string): void {
    const node = this.require(instanceId);
    this.#options.graph.assertReversibleTopology();
    const connections = captureNativeCubeConnections(this.#options.graph, [node]);
    this.#change(
      node,
      () => {
        this.#options.graph.remove(node);
        this.#options.nodes.remove(instanceId);
      },
      () => {
        if (this.#options.graph.getNodeById(comfyNodeId(node)) !== node)
          this.#options.graph.add(node);
        this.#options.nodes.add(node);
        restoreNativeCubeConnections(this.#options.graph, connections);
      },
    );
    this.#options.graph.releaseDefinitions([node]);
  }

  /** Allocate a readable copy label from the current native instance titles. */
  #duplicateTitle(title: string): string {
    const taken = new Set(
      this.#options.nodes.list().map((node) => comfyNodeTitle(node)?.trim().toLowerCase()),
    );
    for (let index = 2; index < 10000; index++) {
      const candidate = `${title} ${index}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    throw new Error('Could not allocate a Cube copy name.');
  }

  /** Publish one coherent native transaction, including compensation before history completion. */
  #change(node: CubeNode, work: () => void, restore: () => void): void {
    const { nodes, history } = this.#options;
    history.beforeChange();
    try {
      nodes.batch(() => {
        try {
          work();
        } catch (error: unknown) {
          try {
            restore();
          } catch (failure: unknown) {
            throw new AggregateError(
              [error, failure],
              'Cube instance change and compensation failed.',
            );
          }
          throw error;
        }
        nodes.changed(node);
      });
    } finally {
      try {
        history.setDirtyCanvas(true, true);
      } finally {
        history.afterChange();
      }
    }
  }
}
