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
/** Restore instance-specific promoted values after Comfy creates durable widget identities. */
import {
  hasOrderedWidgetValues,
  orderedWidgetValues,
} from '../graph/ComfySerializedWidgetValues.js';
import { comfyInputWidget, hasNamedSerializedInputWidget } from '../graph/ComfyInputWidget.js';
import { assignComfyWidgetValue } from '../graph/ComfyWidgetValue.js';
import { comfyWidgetName, optionalComfyNodeWidgets } from '../graph/ComfyNodeWidgets.js';
import { comfyNodeId } from '../graph/ComfyNodeIdentity.js';
import { registeredSubgraphDefinitions } from '../graph/ComfySubgraphDefinitions.js';
import { isRecord } from '../types/common.js';
import type { UnknownRecord } from '../types/common.js';
import type { ComfyGraph, ComfyNode } from '../types/graph.js';
import { getGraphNodes } from '../graph/GraphQuery.js';
import { cloneWidgetValue, isSerializedWidget } from '../graph/WidgetValueSerialization.js';

interface NestedWidgetSnapshot {
  graphId: string;
  nodeId: string;
  values: ReadonlyMap<string, unknown>;
}

/** Keep Cube-owned nested instances separate from shared subgraph definition defaults. */
export class CubeNestedWidgetRestoration {
  readonly #snapshots: NestedWidgetSnapshot[] = [];

  /** Discard unfinished hydration before preparing the next workflow. */
  reset(): void {
    this.#snapshots.length = 0;
  }

  /** Capture current-schema values only for nested nodes inside a Cube-owned definition. */
  capture(
    definition: UnknownRecord,
    definitionIds: ReadonlySet<string>,
    createNode: (type: string) => ComfyNode | null,
  ): void {
    for (const node of Array.isArray(definition.nodes) ? definition.nodes : []) {
      if (!isRecord(node) || typeof node.type !== 'string' || !definitionIds.has(node.type))
        continue;
      if (!hasOrderedWidgetValues(node)) continue;
      const values = new Map<string, unknown>();
      const names = (Array.isArray(node.inputs) ? node.inputs : []).flatMap((input) =>
        isRecord(input) && hasNamedSerializedInputWidget(input)
          ? [comfyInputWidget(input).name]
          : [],
      );
      if (
        names.length === orderedWidgetValues(node).length &&
        new Set(names).size === names.length
      ) {
        for (const [index, name] of names.entries())
          values.set(name, cloneWidgetValue(orderedWidgetValues(node)[index]));
      } else {
        const widgets = optionalComfyNodeWidgets(createNode(node.type));
        if (!widgets || widgets.length !== orderedWidgetValues(node).length) continue;
        for (const [index, widget] of widgets.entries()) {
          if (isSerializedWidget(widget))
            values.set(comfyWidgetName(widget), cloneWidgetValue(orderedWidgetValues(node)[index]));
        }
      }
      this.#snapshots.push({
        graphId: String(definition.id),
        nodeId: String(node.id),
        values,
      });
    }
  }

  /** Apply saved instance values through native setters after host schema migration and identity setup. */
  restore(graph: ComfyGraph | null | undefined): void {
    const definitions = registeredSubgraphDefinitions(graph);
    if (!definitions) {
      this.reset();
      return;
    }
    const graphs = new Map<string, ComfyGraph>();
    for (const [id, candidate] of definitions) {
      if (isRecord(candidate)) graphs.set(String(id), candidate);
    }
    for (const snapshot of this.#snapshots) {
      const node = getGraphNodes(graphs.get(snapshot.graphId)).find(
        (candidate) => String(comfyNodeId(candidate)) === snapshot.nodeId,
      );
      for (const widget of optionalComfyNodeWidgets(node) ?? []) {
        if (snapshot.values.has(comfyWidgetName(widget)))
          assignComfyWidgetValue(
            widget,
            cloneWidgetValue(snapshot.values.get(comfyWidgetName(widget))),
          );
      }
    }
    this.reset();
  }
}
