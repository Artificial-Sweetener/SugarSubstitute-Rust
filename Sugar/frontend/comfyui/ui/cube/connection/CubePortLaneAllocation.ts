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
/** Allocate the vertical lanes that presented Cube boundary ports move to for proximity matches. */

import { comfyNodeCoordinateOrZero } from '../../graph/ComfyNodePosition.js';
import type { ProximityMatch } from '../../overlays/proximity/ProximityModel.js';
import type { ComfyNode } from '../../types/graph.js';

export type CubePortDirection = 'input' | 'output';

export interface CubePortAnchor {
  index: number;
  defaultY: number;
  minY: number;
  maxY: number;
  labelY: number;
}

export interface PortTransition extends CubePortAnchor {
  currentY: number;
  fromY: number;
  targetY: number;
  startedAt: number;
}

export interface NodePresentation {
  input: Map<number, PortTransition>;
  output: Map<number, PortTransition>;
  resolveOriginY: () => number;
}

interface PortAttraction {
  index: number;
  desiredY: number;
  laneY: number;
}

const MIN_PORT_SEPARATION = 18;

/** Collect attractions for every presented Cube endpoint in an authoritative match. */
export function collectAttractions(
  matches: readonly ProximityMatch[],
  presentations: ReadonlyMap<ComfyNode, NodePresentation>,
): Map<ComfyNode, { input: PortAttraction[]; output: PortAttraction[] }> {
  const result = new Map<ComfyNode, { input: PortAttraction[]; output: PortAttraction[] }>();
  for (const match of matches) {
    if (!match.outputNode || !match.inputNode) continue;
    const outputPresentation = presentations.get(match.outputNode);
    const inputPresentation = presentations.get(match.inputNode);
    if (!outputPresentation && !inputPresentation) continue;
    if (!outputPresentation || !inputPresentation) {
      if (outputPresentation && match.outputCube != null) {
        pushAttraction(
          result,
          match.outputNode,
          'output',
          match.outputSlot,
          match.inputPos[1],
          match.inputPos[1],
        );
      }
      if (inputPresentation && match.inputCube != null) {
        pushAttraction(
          result,
          match.inputNode,
          'input',
          match.inputSlot,
          match.outputPos[1],
          match.outputPos[1],
        );
      }
      continue;
    }
    const outputDefault = resolveDefaultGraphY(
      presentations,
      match.outputNode,
      'output',
      match.outputSlot,
      match.outputPos[1],
    );
    const inputDefault = resolveDefaultGraphY(
      presentations,
      match.inputNode,
      'input',
      match.inputSlot,
      match.inputPos[1],
    );
    const preferredY =
      match.outputSlot < match.inputSlot
        ? outputDefault
        : match.inputSlot < match.outputSlot
          ? inputDefault
          : (outputDefault + inputDefault) / 2;
    const outputPort = presentations.get(match.outputNode)?.output.get(match.outputSlot);
    const inputPort = presentations.get(match.inputNode)?.input.get(match.inputSlot);
    const sharedY = resolveFeasibleMatchY(
      preferredY,
      resolvePresentationOrigin(match.outputNode, outputPresentation),
      outputPort,
      resolvePresentationOrigin(match.inputNode, inputPresentation),
      inputPort,
    );
    pushAttraction(result, match.outputNode, 'output', match.outputSlot, sharedY, preferredY);
    pushAttraction(result, match.inputNode, 'input', match.inputSlot, sharedY, preferredY);
  }
  return result;
}

/** Add one desired graph Y to a node-direction collection. */
function pushAttraction(
  target: Map<ComfyNode, { input: PortAttraction[]; output: PortAttraction[] }>,
  node: ComfyNode,
  direction: CubePortDirection,
  index: number,
  desiredY: number,
  laneY: number,
): void {
  const nodeAttractions = target.get(node) ?? { input: [], output: [] };
  target.set(node, nodeAttractions);
  nodeAttractions[direction].push({ index, desiredY, laneY });
}

/** Resolve one registered default graph Y with the endpoint fallback as a safety net. */
function resolveDefaultGraphY(
  presentations: ReadonlyMap<ComfyNode, NodePresentation>,
  node: ComfyNode,
  direction: CubePortDirection,
  index: number,
  fallback: number,
): number {
  const port = presentations.get(node)?.[direction].get(index);
  const presentation = presentations.get(node);
  return port && presentation
    ? resolvePresentationOrigin(node, presentation) + port.defaultY
    : fallback;
}

/** Assign attracted slots to visual lanes while leaving unmatched slots in remaining lanes. */
export function resolvePortTargets(
  ports: readonly PortTransition[],
  attractions: readonly PortAttraction[],
  nodeY: number,
  direction: CubePortDirection,
): Map<number, number> {
  const targets = new Map(ports.map((port) => [port.index, port.defaultY]));
  if (!ports.length || !attractions.length) return targets;
  const orderedLanes = [...ports].sort(
    (left, right) => left.defaultY - right.defaultY || left.index - right.index,
  );
  const attractionByIndex = new Map(
    attractions.map((attraction) => [attraction.index, attraction.desiredY - nodeY]),
  );
  const laneAttractionByIndex = new Map(
    attractions.map((attraction) => [attraction.index, attraction.laneY - nodeY]),
  );
  const attracted = ports
    .filter((port) => attractionByIndex.has(port.index))
    .sort((left, right) => {
      const leftY = laneAttractionByIndex.get(left.index) ?? left.defaultY;
      const rightY = laneAttractionByIndex.get(right.index) ?? right.defaultY;
      return leftY - rightY || left.index - right.index;
    });
  const freeLanes = [...orderedLanes];
  const assigned = new Map<number, PortTransition>();
  for (const port of attracted) {
    const desiredY = laneAttractionByIndex.get(port.index) ?? port.defaultY;
    const laneIndex = nearestLaneIndex(freeLanes, desiredY);
    const [lane] = freeLanes.splice(laneIndex, 1);
    if (lane) assigned.set(port.index, lane);
  }
  const unmatched = ports
    .filter((port) => !assigned.has(port.index))
    .sort((left, right) => left.index - right.index);
  for (const [index, port] of unmatched.entries()) {
    const lane = freeLanes[index];
    if (lane) assigned.set(port.index, lane);
  }
  const visualOrder = [...ports].sort((left, right) => {
    const leftLane = assigned.get(left.index)?.defaultY ?? left.defaultY;
    const rightLane = assigned.get(right.index)?.defaultY ?? right.defaultY;
    return leftLane - rightLane || left.index - right.index;
  });
  const separation = resolveFeasibleSeparation(visualOrder);
  const upperBounds = resolveOrderedUpperBounds(visualOrder, separation);
  let previousY = Number.NEGATIVE_INFINITY;
  for (const [index, port] of visualOrder.entries()) {
    const desired = attractionByIndex.get(port.index);
    const lane = assigned.get(port.index);
    const rawTarget = desired ?? lane?.defaultY ?? port.defaultY;
    const lowerBound = Math.max(
      port.minY,
      direction === 'output' ? port.labelY : port.minY,
      previousY + separation,
    );
    const target = clamp(rawTarget, lowerBound, upperBounds[index] ?? port.maxY);
    targets.set(port.index, target);
    previousY = target;
  }
  return targets;
}

/** Keep a matched pair on one graph Y that both endpoint presentations can reach. */
function resolveFeasibleMatchY(
  preferredY: number,
  outputNodeY: number,
  output: PortTransition | undefined,
  inputNodeY: number,
  input: PortTransition | undefined,
): number {
  if (!output || !input) return preferredY;
  const outputMinimum = outputNodeY + output.labelY;
  const outputMaximum = outputNodeY + output.maxY;
  const inputMinimum = inputNodeY + input.minY;
  const inputMaximum = inputNodeY + input.maxY;
  const sharedMinimum = Math.max(outputMinimum, inputMinimum);
  const sharedMaximum = Math.min(outputMaximum, inputMaximum);
  if (sharedMinimum <= sharedMaximum) {
    return clamp(preferredY, sharedMinimum, sharedMaximum);
  }
  const corridorMinimum = Math.min(outputMaximum, inputMaximum);
  const corridorMaximum = Math.max(outputMinimum, inputMinimum);
  return clamp(preferredY, corridorMinimum, corridorMaximum);
}

/** Reduce separation only when the registered travel range cannot hold every port. */
function resolveFeasibleSeparation(ports: readonly PortTransition[]): number {
  let separation = MIN_PORT_SEPARATION;
  for (let left = 0; left < ports.length; left += 1) {
    for (let right = left + 1; right < ports.length; right += 1) {
      const leftPort = ports[left];
      const rightPort = ports[right];
      if (!leftPort || !rightPort) continue;
      const available = (rightPort.maxY - leftPort.minY) / (right - left);
      separation = Math.min(separation, Math.max(0, available));
    }
  }
  return separation;
}

/** Reserve enough upper space for every later port before assigning current targets. */
function resolveOrderedUpperBounds(ports: readonly PortTransition[], separation: number): number[] {
  const upperBounds = ports.map((port) => port.maxY);
  for (let index = ports.length - 2; index >= 0; index -= 1) {
    const port = ports[index];
    const nextUpper = upperBounds[index + 1];
    if (!port || nextUpper === undefined) continue;
    upperBounds[index] = Math.max(port.minY, Math.min(port.maxY, nextUpper - separation));
  }
  return upperBounds;
}

/** Select the available visual lane closest to one desired local position. */
function nearestLaneIndex(lanes: readonly PortTransition[], desiredY: number): number {
  let selected = 0;
  let distance = Number.POSITIVE_INFINITY;
  for (const [index, lane] of lanes.entries()) {
    const candidateDistance = Math.abs(lane.defaultY - desiredY);
    if (candidateDistance < distance) {
      distance = candidateDistance;
      selected = index;
    }
  }
  return selected;
}

/** Interpolate one transition with a smooth finite ease curve. */
export function interpolate(port: PortTransition, now: number, durationMs: number): number {
  const progress = clamp((now - port.startedAt) / durationMs, 0, 1);
  const eased = progress * progress * (3 - 2 * progress);
  return port.fromY + (port.targetY - port.fromY) * eased;
}

/** Normalize external layout geometry before it enters animation state. */
export function normalizeAnchor(anchor: CubePortAnchor): CubePortAnchor {
  const minY = finite(anchor.minY, 0);
  const maxY = Math.max(minY, finite(anchor.maxY, minY));
  return {
    index: Math.max(0, Math.trunc(finite(anchor.index, 0))),
    defaultY: clamp(finite(anchor.defaultY, minY), minY, maxY),
    minY,
    maxY,
    labelY: clamp(finite(anchor.labelY, minY), minY, maxY),
  };
}

/** Avoid restarting animation when a render pass reports unchanged geometry. */
export function sameAnchor(left: CubePortAnchor, right: CubePortAnchor): boolean {
  const layoutTolerance = 0.25;
  return (
    left.index === right.index &&
    Math.abs(left.defaultY - right.defaultY) < layoutTolerance &&
    Math.abs(left.minY - right.minY) < layoutTolerance &&
    Math.abs(left.maxY - right.maxY) < layoutTolerance &&
    Math.abs(left.labelY - right.labelY) < layoutTolerance
  );
}

/** Resolve one renderer-owned origin without trusting an invalid adapter result. */
export function resolvePresentationOrigin(node: ComfyNode, presentation: NodePresentation): number {
  return finite(presentation.resolveOriginY(), comfyNodeCoordinateOrZero(node, 1));
}

/** Return one finite number or its explicit fallback. */
function finite(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

/** Clamp one number to an inclusive finite range. */
function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}
