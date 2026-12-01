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
/** Classify the narrow node semantics shared with SugarSubstitute Cube cards. */

import { comfyStringSocketType } from '../graph/ComfySocketType.js';
import { comfyNodeInputs, comfyNodeOutputs } from '../graph/ComfyNodeSockets.js';
import { optionalNativeSubgraphFlag } from '../graph/ComfyNodeSubgraph.js';
import { trimmedComfyClassName } from '../graph/ComfyNodeType.js';
import { comfyWidgetName, comfyNodeWidgets } from '../graph/ComfyNodeWidgets.js';
import type { ComfyNode } from '../types/graph.js';

const HARD_HIDDEN_CLASSES = new Set(['SimpleSyrup.ScheduleAndEncodePromptsWithPromptControl']);
const HOST_OWNED_ACTIVATION_CLASSES = new Set(['VectorscopeCC']);
const NON_RESOURCE_SIGNALS = new Set([
  'ANY',
  'BOOLEAN',
  'COMBO',
  'FLOAT',
  'IMAGE',
  'INT',
  'INTEGER',
  'LATENT',
  'LIST',
  'MASK',
  'NUMBER',
  'STRING',
]);

/** Return whether Substitute treats this infrastructure node as hard-hidden. */
export function isHardHiddenCubeFaceNode(node: ComfyNode): boolean {
  return HARD_HIDDEN_CLASSES.has(trimmedComfyClassName(node));
}

/** Return whether Substitute suppresses the generic activation switch for a worker. */
export function cubeFaceNodeAllowsActivationControl(node: ComfyNode): boolean {
  if (isHardHiddenCubeFaceNode(node)) return false;
  return !isCubeFaceSamplerWorker(node);
}

/** Identify sampler workers consistently for activation and title presentation. */
export function isCubeFaceSamplerWorker(node: ComfyNode): boolean {
  if (trimmedComfyClassName(node) === 'KSampler') return true;
  const widgetNames = new Set(
    (comfyNodeWidgets(node) ?? []).map(
      (widget) => comfyWidgetName(widget)?.trim().toLowerCase() ?? '',
    ),
  );
  return widgetNames.has('steps') && widgetNames.has('denoise');
}

/** Infer resource/config types that pass through one ordinary graph node. */
export function inferCubeFaceTransformSignals(node: ComfyNode): ReadonlySet<string> {
  if (
    optionalNativeSubgraphFlag(node) === true ||
    isHardHiddenCubeFaceNode(node) ||
    HOST_OWNED_ACTIVATION_CLASSES.has(trimmedComfyClassName(node))
  ) {
    return new Set();
  }
  return cubeFaceResourcePassThrough(node);
}

/** Classify resource transforms independently from activation presentation and resource providers. */
export function cubeFaceResourcePassThrough(node: ComfyNode): ReadonlySet<string> {
  const inputs = new Set(
    (comfyNodeInputs(node) ?? [])
      .map((slot) => resourceSignal(comfyStringSocketType(slot)))
      .filter((signal): signal is string => signal !== null),
  );
  return new Set(
    (comfyNodeOutputs(node) ?? [])
      .map((slot) => resourceSignal(comfyStringSocketType(slot)))
      .filter((signal): signal is string => signal !== null && inputs.has(signal)),
  );
}

/** Normalize one resource/config type and reject ordinary data/widget signals. */
function resourceSignal(value: string | null): string | null {
  const normalized = value?.trim().toUpperCase() ?? '';
  return normalized && !NON_RESOURCE_SIGNALS.has(normalized) ? normalized : null;
}
