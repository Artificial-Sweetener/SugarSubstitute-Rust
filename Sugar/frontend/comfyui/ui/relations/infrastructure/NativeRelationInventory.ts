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
/** Inventory editing surfaces without enrolling hidden native subgraph implementation fields. */
import { currentComfyWidgetValue } from '../../graph/ComfyWidgetValue.js';
import { comfyNodeTitle } from '../../graph/ComfyNodeTitle.js';
import { semanticFieldName } from '../domain/FieldMeaning.js';
import { uppercaseComfySocketType } from '../../graph/ComfySocketType.js';
import { comfyNodeGraph } from '../../graph/ComfyNodeGraph.js';
import {
  activeComfyRelationMode,
  numericComfyNodeMode,
  comfyExecutionMode,
} from '../../graph/ComfyNodeExecutionMode.js';
import {
  comfyNodeProperties,
  establishedComfyNodeProperties,
  rereadComfyNodeText,
} from '../../graph/ComfyNodeProperties.js';
import { comfyNodeInputs, comfyNodeOutputs } from '../../graph/ComfyNodeSockets.js';
import { optionalComfyInputWidgetName } from '../../graph/ComfyInputWidget.js';
import { redrawAttachedComfyGraph } from '../../graph/ComfyGraphRedraw.js';
import { commitComfyWidgetEdit } from '../../graph/ComfyWidgetChange.js';
import { comfyNodeType, registeredComfyClassName } from '../../graph/ComfyNodeType.js';
import { comfyWidgetName, findComfyNodeWidget } from '../../graph/ComfyNodeWidgets.js';
import { comfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import { nativeNodeSubgraph, optionalNativeSubgraphFlag } from '../../graph/ComfyNodeSubgraph.js';
import { nativeGraphNodes } from '../../graph/GraphQuery.js';
import type {
  ComfyGraph,
  ComfyInput,
  ComfyNode,
  ComfyOutput,
  ComfyWidget,
} from '../../types/graph.js';
import { cubeRelationNode, rootRelationNode, relationField } from '../domain/RelationKeys.js';
import { displayInstanceId } from '../../cube/node/CubeNodeCatalog.js';
import { isCubeNode } from '../../cube/node/ComfyCubeNodeFactory.js';
import { NativeSubgraphBoundaryResolver } from '../../cube/graph/NativeSubgraphBoundaryResolver.js';
import { cubeFaceRevealableWidgets } from '../../surface/CubeFaceWidgetPolicy.js';
import { projectNodeCards } from '../../surface/NodeCardProjection.js';
import { parseCubeSurfaceState } from '../../surface/CubeSurfaceState.js';
import { cubeFaceResourcePassThrough } from '../../surface/CubeFaceNodeSemantics.js';
import {
  cubeFacePromptRole,
  findCubeFacePromptWidget,
} from '../../surface/CubeFacePromptPolicy.js';
import {
  orderWorkflowNodes,
  type WorkflowNodeConnection,
} from '../../surface/WorkflowNodeOrder.js';
import { resolveCubeFaceRevealDecision } from '../../surface/CubeFaceRevealPolicy.js';
import type { CubeFaceCardStateService } from '../../surface/CubeFaceCardStateService.js';
import { readNativeSeedControl } from '../../surface/appearance/ComfyNativeSeedControl.js';
import { intersectFieldDomains } from '../domain/FieldCompatibility.js';
import type { EditableRelationField, RelationInventory } from '../application/RelationPorts.js';
import type { NodeContract } from '../domain/RelationContracts.js';
import { isFieldValue, nativeFieldDomain } from './NativeFieldContract.js';
import { NativeRelationIdentity } from './NativeRelationIdentity.js';

/** Retain native owners alongside a validated renderer-independent candidate inventory. */
export class NativeRelationInventory {
  readonly #boundary: NativeSubgraphBoundaryResolver;
  readonly owners = new Map<
    string,
    {
      node: ComfyNode;
      widget: ComfyWidget;
      face: ComfyNode;
      /** The workflow's own node that shows the field: the node itself or its Cube. */
      root: ComfyNode;
      cubeId: string | null;
      executionId: string;
      nodeId: string;
      /** The input the field reaches on the node that executes it. */
      inputName: string;
    }
  >();

  /** Reuse native exposure resolution instead of scanning nested implementation settings. */
  constructor(
    logger: Pick<Console, 'warn'>,
    private readonly getCardState: () => CubeFaceCardStateService | null = () => null,
  ) {
    this.#boundary = new NativeSubgraphBoundaryResolver(logger);
  }

  /** The nodes behind the fields last read, without those whose own node has left the graph since. */
  placedNodes(graph: ComfyGraph): Set<ComfyNode> {
    const placed = new Set(nativeGraphNodes(graph));
    return new Set(
      [...this.owners.values()].flatMap((owner) =>
        placed.has(owner.root) ? [owner.face, owner.node] : [],
      ),
    );
  }

  /** Read root fields and Cube-face capabilities regardless of renderer or viewport state. */
  read(
    graph: ComfyGraph | null | undefined,
    connections: readonly WorkflowNodeConnection[] = [],
    cubeOrder: readonly string[] | null = null,
  ): RelationInventory {
    this.owners.clear();
    const fields: EditableRelationField[] = [],
      nodes: NodeContract[] = [];
    const configurationIdentities = new NativeRelationIdentity();
    const editableNodes: Array<{ id: string; readMode(): number; writeMode(mode: number): void }> =
      [];
    const cubeIds = new Set<string>();
    for (const root of graph ? orderWorkflowNodes(graph, connections, cubeOrder) : []) {
      if (isCubeNode(root)) {
        const cubeId = displayInstanceId(root);
        // A pasted Cube carries the identity it was copied with until the node lifecycle gives
        // it its own; until then it has no relations to read.
        if (cubeIds.has(cubeId)) continue;
        cubeIds.add(cubeId);
        const surface = parseCubeSurfaceState(
          establishedComfyNodeProperties(root).sugarcubes_surface,
        );
        const cards = projectNodeCards(
          nativeGraphNodes(nativeNodeSubgraph(root)) ?? [],
          surface,
          nativeNodeSubgraph(root),
          root,
        );
        for (const card of cards) {
          const face = card.node;
          const symbol =
            typeof comfyNodeProperties(face)?.sugarcubes_symbol === 'string'
              ? rereadComfyNodeText(face, 'sugarcubes_symbol')
              : String(comfyNodeId(face));
          const nodeId = cubeRelationNode(cubeId, symbol);
          const label = `${comfyNodeTitle(root) ?? 'Cube'} · ${card.label}`;
          const owned = cubeFaceRevealableWidgets(face).map((widget) => ({
            node: face,
            widget,
            name: comfyWidgetName(widget),
          }));
          for (const source of card.widgetSources ?? []) {
            const widget = findComfyNodeWidget(source.node, () => source.name);
            if (widget) owned.push({ node: source.node, widget, name: source.targetName });
          }
          const candidates = owned.flatMap(({ node, widget, name }) =>
            this.#field(
              nodeId,
              cubeId,
              label,
              face,
              node,
              widget,
              name,
              `${String(comfyNodeId(root))}:${String(comfyNodeId(face))}`,
              root,
            ),
          );
          fields.push(...candidates);
          const cardState = surface.cards[String(comfyNodeId(face))];
          const promptWidget = findCubeFacePromptWidget(face);
          const promptRole = cubeFacePromptRole(face);
          const activation = resolveCubeFaceRevealDecision(face, cardState);
          const configurationIdentity = configurationIdentities.read(
            face,
            symbol,
            candidates.map((field) => field.contract.name),
          );
          const activeMode = activeComfyRelationMode(face);
          nodes.push({
            id: nodeId,
            cubeId,
            cubeLabel: comfyNodeTitle(root) ?? 'Cube',
            label,
            classType: registeredComfyClassName(face),
            configurationIdentity: configurationIdentity ?? nodeId,
            fields: candidates.map((candidate) => candidate.contract),
            linkable:
              (isResourcePatch(face) || promptWidget !== null) &&
              !isResourceProvider(face) &&
              configurationIdentity !== null &&
              optionalNativeSubgraphFlag(face) !== true,
            ...(promptWidget ? { promptRole } : {}),
            mode: activation.enabledChoice
              ? (cardState?.activeMode ?? activeMode)
              : comfyExecutionMode.bypass,
          });
          editableNodes.push({
            id: nodeId,
            readMode: () => numericComfyNodeMode(face),
            writeMode: (mode) => {
              const owner = this.getCardState();
              if (!owner) throw new Error('Cube card activation owner is unavailable.');
              owner.setExecutionMode(root, String(comfyNodeId(face)), mode);
            },
          });
        }
      } else {
        const nodeId = rootRelationNode(String(comfyNodeId(root)));
        for (const widget of cubeFaceRevealableWidgets(root))
          fields.push(
            ...this.#field(
              nodeId,
              null,
              comfyNodeTitle(root) ?? comfyNodeType(root) ?? 'Node',
              root,
              root,
              widget,
              comfyWidgetName(widget),
              String(comfyNodeId(root)),
              root,
            ),
          );
      }
    }
    return { fields, nodes, editableNodes };
  }

  /** Synchronize explicitly exposed leaf values before native Cube serialization. */
  prepareField(id: string, value: string | number | boolean): void {
    const owner = this.owners.get(id);
    if (!owner || optionalNativeSubgraphFlag(owner.node) !== true) return;
    for (const target of this.#boundary.resolveWidgetTargets(
      owner.node,
      comfyWidgetName(owner.widget),
    )) {
      const name =
        optionalComfyInputWidgetName(comfyNodeInputs(target.node)?.[target.inputSlot]) ??
        target.inputName;
      const widget = findComfyNodeWidget(target.node, name);
      if (widget) writeNativeField(target.node, widget, value);
    }
  }

  /** Deduplicate forwarded controls and infer meaning only through explicitly exposed boundaries. */
  #field(
    nodeId: string,
    cubeId: string | null,
    label: string,
    face: ComfyNode,
    node: ComfyNode,
    widget: ComfyWidget,
    name: string,
    executionId: string,
    root: ComfyNode,
  ): EditableRelationField[] {
    const origins = this.#boundary.resolveWidgetOrigins(face, name);
    const meanings = new Set(origins.map((origin) => semanticFieldName(origin.inputName)));
    if (meanings.size !== 1) return [];
    const current = currentComfyWidgetValue(widget);
    if (!isFieldValue(current)) return [];
    const semantic = [...meanings][0] ?? '';
    const facadeDomain = nativeFieldDomain(face, widget, origins[0]?.inputName ?? name);
    if (!facadeDomain) return [];
    const targets =
      optionalNativeSubgraphFlag(face) === true
        ? this.#boundary.resolveWidgetTargets(face, name)
        : [];
    const domains = targets.map((target) => {
      const inputName =
        optionalComfyInputWidgetName(comfyNodeInputs(target.node)?.[target.inputSlot]) ??
        target.inputName;
      const leafWidget = findComfyNodeWidget(target.node, inputName);
      return leafWidget ? nativeFieldDomain(target.node, leafWidget, inputName) : null;
    });
    if (domains.some((domain) => domain === null)) return [];
    const domain = intersectFieldDomains([
      facadeDomain,
      ...domains.flatMap((domain) => (domain ? [domain] : [])),
    ]);
    if (!domain) return [];
    const id = relationField(nodeId, name);
    if (this.owners.has(id)) return [];
    const inputName = origins[0]?.inputName ?? name;
    this.owners.set(id, { node, widget, face, root, cubeId, executionId, nodeId, inputName });
    const seedMode =
      semantic === 'seed'
        ? readNativeSeedControl(node, comfyWidgetName(widget))?.readMode()
        : undefined;
    return [
      {
        contract: {
          id,
          nodeId,
          cubeId,
          label: `${label} · ${name}`,
          name,
          semantic,
          domain,
          value: current,
          ...(seedMode ? { seedMode } : {}),
          linkable: !isResourceProvider(face),
        },
        read: () => {
          const value = currentComfyWidgetValue(widget);
          return isFieldValue(value) ? value : '';
        },
        write: (value) => writeNativeField(node, widget, value),
        ...(seedMode
          ? {
              writeSeedMode: (mode: typeof seedMode) =>
                readNativeSeedControl(node, comfyWidgetName(widget))?.writeMode(mode, 'step'),
            }
          : {}),
      },
    ];
  }
}

const relationResourceTypes = new Set(['MODEL', 'CLIP', 'VAE']);

/** Exclude resource origins such as loaders by requiring a MODEL/CLIP/VAE input and matching output. */
function isResourcePatch(node: ComfyNode): boolean {
  return [...cubeFaceResourcePassThrough(node)].some((resource) =>
    relationResourceTypes.has(resource),
  );
}

/** Respect inheritance's resource-origin distinction without maintaining a loader class list. */
function isResourceProvider(node: ComfyNode): boolean {
  const isResource = (socket: ComfyInput | ComfyOutput): boolean => {
    const type = uppercaseComfySocketType(socket);
    return type !== null && relationResourceTypes.has(type);
  };
  return (
    (comfyNodeOutputs(node) ?? []).some(isResource) &&
    !(comfyNodeInputs(node) ?? []).some(isResource)
  );
}

/** Commit through the real widget owner while retaining native callback and graph change semantics. */
function writeNativeField(
  node: ComfyNode,
  widget: ComfyWidget,
  value: string | number | boolean,
): void {
  if (currentComfyWidgetValue(widget) === value) return;
  const previous = currentComfyWidgetValue(widget);
  commitComfyWidgetEdit(node, widget, value, previous, 'canvas');
  redrawAttachedComfyGraph(comfyNodeGraph(node));
}
