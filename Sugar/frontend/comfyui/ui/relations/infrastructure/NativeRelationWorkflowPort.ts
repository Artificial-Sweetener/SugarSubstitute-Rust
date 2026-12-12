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
/** Adapt native workflow transactions and metadata to typed relation use cases. */
import { checkedComfyGraphExtra, setComfyGraphExtra } from '../../graph/ComfyGraphExtra.js';
import { beginComfyGraphChange, finishComfyGraphChange } from '../../graph/ComfyGraphHistory.js';
import { redrawComfyGraph } from '../../graph/ComfyGraphRedraw.js';
import type { ComfyGraph, ComfyNode } from '../../types/graph.js';
import { refreshNativeNodeCards } from '../../surface/NativeNodeCardRefresh.js';
import type { WorkflowNodeConnection } from '../../surface/WorkflowNodeOrder.js';
import type { CubeFaceCardStateService } from '../../surface/CubeFaceCardStateService.js';
import type { RelationWorkflowPort, RelationInventory } from '../application/RelationPorts.js';
import type { RelationState } from '../domain/RelationContracts.js';
import { NativeRelationInventory } from './NativeRelationInventory.js';
import { readImportedScriptRelations } from '../../workflow/ImportedScriptState.js';
import { readImportedNodeLinks } from '../../workflow/ImportedNodeLinks.js';
import {
  graphComposition,
  withComposition,
} from '../../workflow/infrastructure/ComfyWorkflowComposition.js';
import { isRecord } from '../../types/common.js';
import { discoverOverrides } from '../domain/RelationResolver.js';
import { semanticFieldName } from '../domain/FieldMeaning.js';
import { emptyRelationState } from '../domain/RelationContracts.js';
import {
  pageRelationState,
  parseRelationState,
  RELATION_METADATA_KEY,
} from './RelationWorkflowMetadata.js';

/** Keep native history and durable workflow state under one integration owner. */
export class NativeRelationWorkflowPort implements RelationWorkflowPort {
  readonly inventorySource: NativeRelationInventory;
  #transactionDepth = 0;
  #pendingRefresh: { graph: ComfyGraph; nodes: Set<ComfyNode> } | null = null;

  /** Resolve the root workflow lazily so navigation and loading do not change relation scope. */
  constructor(
    private readonly getGraph: () => ComfyGraph | null | undefined,
    private readonly document: Document,
    logger: Pick<Console, 'warn'>,
    getCardState: () => CubeFaceCardStateService | null,
    private readonly getConnections: (
      graph: ComfyGraph,
    ) => readonly WorkflowNodeConnection[] = () => [],
    private readonly getCubeOrder: () => readonly string[] | null = () => null,
  ) {
    this.inventorySource = new NativeRelationInventory(logger, getCardState);
  }

  /** Read live exposed field capabilities through the shared inventory adapter. */
  inventory(): RelationInventory {
    const graph = this.getGraph();
    return this.inventorySource.read(
      graph,
      graph ? this.getConnections(graph) : [],
      graph ? this.getCubeOrder() : null,
    );
  }

  /** Identify value transactions whose effects have already been reconciled by the application owner. */
  get editing(): boolean {
    return this.#transactionDepth > 0;
  }

  /** Parse fresh metadata on each reconciliation so native undo and workflow switching remain authoritative. */
  load(inventory?: RelationInventory): RelationState {
    const graph = this.getGraph();
    if (!graph) return emptyRelationState();
    const page = pageRelationState(graph);
    if (page) return page;
    const state = emptyRelationState();
    const composition = graphComposition(graph);
    if (
      !composition ||
      composition.schema_version !== 1 ||
      (!Array.isArray(composition.value_relations) && !isRecord(composition.script_state))
    )
      return state;
    if (inventory) {
      for (const node of inventory.nodes) if (node.linkable) state.nodeLinks[node.id] = null;
      if (isRecord(composition.script_state)) {
        const fields = inventory.fields.map((field) => field.contract);
        for (const group of discoverOverrides(fields, state))
          if (group.members.every((field) => field.cubeId))
            state.overrides[group.key] = {
              enabled: false,
              value: group.value,
              seedMode: group.seedMode,
            };
      }
    }
    const workflow = graph as Record<string, unknown>;
    for (const { target, source } of readImportedNodeLinks(workflow) ?? [])
      state.nodeLinks[target] = source;
    const imported = readImportedScriptRelations(workflow);
    for (const { key, value } of imported.overrides)
      state.overrides[semanticFieldName(key)] = {
        enabled: true,
        value,
        seedMode: imported.fixedSeedOverrides.includes(key) ? 'fixed' : 'randomize',
      };
    for (const { field, value } of imported.ownValues) state.locals[field] = value;
    for (const field of imported.fixedSeedFields) state.localSeedModes[field] = 'fixed';
    return state;
  }

  /** Save a detached validated snapshot without modifying Cube definitions or flavors. */
  save(state: RelationState): void {
    const graph = this.getGraph();
    if (!graph) return;
    const extra = checkedComfyGraphExtra(graph, {});
    const migrated = withComposition(extra, (composition) => {
      if (composition.schema_version === 1 && Array.isArray(composition.value_relations)) {
        const kept = composition.value_relations.filter(
          (entry: unknown) =>
            !isRecord(entry) || (entry.kind !== 'field_link' && entry.kind !== 'global_override'),
        );
        if (kept.length !== composition.value_relations.length) return { value_relations: kept };
      }
      return null;
    });
    if (
      migrated === extra &&
      JSON.stringify(extra[RELATION_METADATA_KEY]) === JSON.stringify(state)
    )
      return;
    // Ordinary field edits retain the host's shared bag. A migration replaces both records together.
    migrated[RELATION_METADATA_KEY] = parseRelationState(state);
    setComfyGraphExtra(graph, migrated);
  }

  /** Join an existing native history transaction without opening a second undo entry. */
  joinTransaction(operation: () => void): void {
    this.#transactionDepth++;
    try {
      operation();
    } finally {
      this.#transactionDepth--;
    }
  }

  /** Bracket one user intent and its dependent writes as a single native history transaction. */
  transaction(operation: () => void): void {
    const graph = this.getGraph(),
      outer = this.#transactionDepth === 0;
    if (outer) beginComfyGraphChange(graph);
    this.#transactionDepth++;
    try {
      operation();
    } finally {
      try {
        if (outer) finishComfyGraphChange(graph);
      } finally {
        this.#transactionDepth--;
      }
    }
  }

  /** Render effective values and visibility together once their synchronous transaction settles. */
  refresh(nodeIds: readonly string[]): void {
    if (!nodeIds.length) return;
    const graph = this.getGraph();
    if (!graph) return;
    const affected = new Set(nodeIds);
    const nodes = [
      ...new Set(
        [...this.inventorySource.owners.values()].flatMap((owner) =>
          affected.has(owner.nodeId) ? [owner.face, owner.node] : [],
        ),
      ),
    ];
    if (!nodes.length) return;
    if (this.#pendingRefresh?.graph === graph) {
      for (const node of nodes) this.#pendingRefresh.nodes.add(node);
      return;
    }
    const pending = { graph, nodes: new Set(nodes) };
    this.#pendingRefresh = pending;
    queueMicrotask(() => {
      if (this.#pendingRefresh !== pending) return;
      this.#pendingRefresh = null;
      if (this.getGraph() !== graph) return;
      const current = new Set(
        [...this.inventorySource.owners.values()].flatMap((owner) => [owner.face, owner.node]),
      );
      const mounted = [...pending.nodes].filter((node) => current.has(node));
      if (!mounted.length) return;
      redrawComfyGraph(graph);
      refreshNativeNodeCards(this.document, { kind: 'nodes', nodes: mounted });
    });
  }
}
