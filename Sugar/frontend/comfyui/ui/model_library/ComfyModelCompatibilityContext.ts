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
/** Read masonry model lineage through native graph connections and portable Cube requirements. */
import { currentComfyWidgetValue, hasCurrentComfyWidgetText } from '../graph/ComfyWidgetValue.js';
import { comfySocketName } from '../graph/ComfySocketName.js';
import { comfySocketType } from '../graph/ComfySocketType.js';
import { checkedComfyGraphExtra } from '../graph/ComfyGraphExtra.js';
import { comfyNodeInputs, hasComfyNodeInputs } from '../graph/ComfyNodeSockets.js';
import { comfySocketLink, hasDefinedComfySocketLink } from '../graph/ComfySocketLinks.js';
import { comfyNodeWidgets, hasComfyNodeWidgets } from '../graph/ComfyNodeWidgets.js';
import { canonicalLinkOriginId } from '../graph/ComfyLinkEndpoints.js';
import { comfyNodeId } from '../graph/ComfyNodeIdentity.js';
import { preferredGraphLinks } from '../graph/GraphQuery.js';
import { isRecord } from '../types/common.js';
import type { UnknownRecord } from '../types/common.js';
import type { ModelCatalogItem, ModelCatalogSnapshot } from './ModelCatalog.js';
import type { ModelPickerBinding } from './ModelPickerBinding.js';
import type { ModelCompatibilityContext } from './ModelCompatibility.js';
import { decodeModelRequirement } from '../cube/ModelRequirement.js';
import { resolveModelFamily } from './ModelRelationships.js';
import { isCubeNode } from '../cube/node/ComfyCubeNodeFactory.js';
import { readCubeModelRequirement } from '../cube/node/CubeNodeInstanceCatalog.js';
import { isScopedModelKind } from './ModelPickerCompatibilityScope.js';
import { findModelGraphNode, locateModelGraph } from './ComfyModelGraph.js';
import type { GraphScope } from './ComfyModelGraph.js';

/** Restrict special filtering to masonry, including native cards projected on Cube faces. */
export function comfyModelCompatibilityContext(
  app: unknown,
  binding: ModelPickerBinding,
  snapshot: ModelCatalogSnapshot,
): ModelCompatibilityContext | null {
  if (!isScopedModelKind(binding.kind)) return null;
  if (!binding.anchor.closest('.sugarcubes-workflow-masonry, .sugarcubes-cube-face')) return null;
  const located = locateModelGraph(app, binding);
  if (!located) return null;
  return modelCompatibilityContext(
    located.scope,
    [located.node],
    snapshot,
    binding.kind === 'loras',
  );
}

/** Use the same Cube requirement and connected checkpoint for each prompt's actual encoders. */
export function comfyPromptModelCompatibilityContext(
  app: unknown,
  prompt: object,
  encoders: readonly object[],
  snapshot: ModelCatalogSnapshot,
): ModelCompatibilityContext | null {
  const scope = findModelGraphNode(app, prompt);
  if (!scope) return null;
  return modelCompatibilityContext(
    scope,
    scope.nodes.filter((node) => encoders.includes(node)),
    snapshot,
    true,
  );
}

function modelCompatibilityContext(
  scope: GraphScope,
  nodes: readonly UnknownRecord[],
  snapshot: ModelCatalogSnapshot,
  addon: boolean,
): ModelCompatibilityContext | null {
  const assigned = isCubeNode(scope.owner) ? readCubeModelRequirement(scope.owner) : null;
  if (assigned && !assigned.architecture && !assigned.family) return null;
  if (addon) {
    const upstream = nodes.map((node) => upstreamModel(scope, node, snapshot, new Set()));
    const model = upstream[0];
    if (model && upstream.every((item) => item?.id === model.id)) {
      const architecture = model.traits?.architecture || model.architecture?.base || '';
      const family = model.traits?.conflict
        ? ''
        : model.traits?.family ||
          (architecture === 'SDXL'
            ? ''
            : resolveModelFamily(snapshot.relationships, architecture)?.key) ||
          '';
      if (architecture || family)
        return { architecture, family, addon, label: model.traits?.familyName || architecture };
    }
  }
  const extra = checkedComfyGraphExtra(scope.graph, {});
  const identity = isRecord(extra.sugarcubes_cube) ? extra.sugarcubes_cube : {};
  const document = isRecord(extra.sugarcubes_document) ? extra.sugarcubes_document : {};
  const metadata = isRecord(document.metadata) ? document.metadata : {};
  const requirement =
    assigned ?? decodeModelRequirement(identity.model_requirements ?? metadata.model_requirements);
  if (requirement)
    return requirement.architecture || requirement.family
      ? { ...requirement, addon, label: requirement.family || requirement.architecture }
      : null;
  const target = typeof identity.target_model === 'string' ? identity.target_model : '';
  const family = resolveModelFamily(snapshot.relationships, target);
  return family?.architecture
    ? {
        architecture: family.architecture,
        family: addon || family.parent ? family.key : '',
        addon,
        label: family.name,
      }
    : null;
}

/** Follow MODEL edges through reroutes and chained addons without choosing one side of a branch. */
function upstreamModel(
  scope: GraphScope,
  node: UnknownRecord,
  snapshot: ModelCatalogSnapshot,
  seen: Set<object>,
): ModelCatalogItem | null {
  if (seen.has(node) || seen.size > 2048) return null;
  seen.add(node);
  if (hasComfyNodeWidgets(node))
    for (const widget of comfyNodeWidgets(node)) {
      if (
        !isRecord(widget) ||
        typeof widget.name !== 'string' ||
        !hasCurrentComfyWidgetText(widget)
      )
        continue;
      const value = currentComfyWidgetValue(widget);
      const kind = snapshot.fieldContracts.find(
        (field) => field.classType === node.type && field.inputName === widget.name,
      )?.kind;
      if (kind !== 'checkpoints' && kind !== 'diffusion_models') continue;
      const normalize = (value: string) => value.replaceAll('\\', '/').toLowerCase();
      const matches = snapshot.items.filter(
        (item) =>
          item.kind === kind &&
          [item.value, ...(item.aliases ?? [])].some(
            (option) => normalize(option) === normalize(value),
          ),
      );
      return matches.length === 1 ? (matches[0] ?? null) : null;
    }
  const inputs = hasComfyNodeInputs(node)
    ? comfyNodeInputs(node)
        .filter(isRecord)
        .filter(
          (input) =>
            comfySocketType(input) === 'MODEL' ||
            comfySocketName(input) === 'model' ||
            comfySocketType(input) === 'CLIP' ||
            node.type === 'Reroute',
        )
    : [];
  const connected = inputs.filter(
    (input) => hasDefinedComfySocketLink(input) && comfySocketLink(input) !== null,
  );
  const modelInputs = connected.filter(
    (input) => comfySocketType(input) === 'MODEL' || comfySocketName(input) === 'model',
  );
  const primary = modelInputs.length ? modelInputs : connected;
  const input = primary.length === 1 ? primary[0] : undefined;
  if (!hasDefinedComfySocketLink(input)) return null;
  const id = comfySocketLink(input);
  const links = preferredGraphLinks<unknown>(scope.graph);
  const link: unknown =
    links instanceof Map
      ? links.get(id)
      : isRecord(links)
        ? links[String(id)]
        : Array.isArray(links)
          ? links.find((value) => isRecord(value) && value.id === id)
          : null;
  if (!isRecord(link)) return null;
  const origin = scope.nodes.find(
    (candidate) => String(comfyNodeId(candidate)) === String(canonicalLinkOriginId(link)),
  );
  return origin ? upstreamModel(scope, origin, snapshot, seen) : null;
}
