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
/** Rebind persisted subgraph widget values to current fields by stable name. */

import { currentComfyWidgetValue } from './ComfyWidgetValue.js';
import {
  hasOrderedWidgetValues,
  orderedWidgetValues,
  setOrderedWidgetValues,
} from './ComfySerializedWidgetValues.js';
import { comfyWidgetOptions } from './ComfyWidgetOptions.js';
import { checkedComfyNodeInputs } from './ComfyNodeSockets.js';
import {
  hasTextInputWidgetName,
  comfyInputWidget,
  comfyInputWidgetName,
  optionalComfyInputWidgetName,
} from './ComfyInputWidget.js';
import { optionalComfySocketLink } from './ComfySocketLinks.js';
import { firstNonemptyComfyNodeType } from './ComfyNodeType.js';
import {
  comfyWidgetName,
  optionalComfyWidgetName,
  checkedComfyNodeWidgets,
} from './ComfyNodeWidgets.js';
import { comfyNodeIdText, optionalComfyNodeId } from './ComfyNodeIdentity.js';
import {
  cloneWidgetValue,
  isSerializedWidget,
  readCurrentWidgetValue,
} from './WidgetValueSerialization.js';
import { indexSubgraphBoundaryWidgetNames } from './SubgraphBoundaryWidgetIdentities.js';
import { isComfySeedModeControl, isSeedMode } from './ComfySeedMode.js';
import type { UnknownRecord } from '../types/common.js';
import type { ComfyLink, ComfyNode, ComfyWidget } from '../types/graph.js';

export interface SubgraphWithNodes extends UnknownRecord {
  links?: ComfyLink[];
  nodes?: ComfyNode[];
}

export interface SubgraphWidgetRebindOptions {
  unavailableNode: 'error' | 'preserve';
  historicalWidgetNames?: (node: ComfyNode) => readonly string[] | null;
  unidentifiedValues?: 'error' | 'discard';
  /**
   * Whether another owner authors this field's saved value, which then stands even where a
   * picker would offer its default instead.
   */
  ownedValue?: (node: ComfyNode, widgetName: string) => boolean;
}

/** Rebuild subgraph widget arrays against the complete current widget layout. */
export function rebindSubgraphWidgetValues(
  subgraph: SubgraphWithNodes,
  createNode: ((type: string | undefined) => ComfyNode | null) | null | undefined,
  options: SubgraphWidgetRebindOptions = { unavailableNode: 'error' },
): SubgraphWithNodes {
  prepareSubgraphWidgetValues(subgraph, createNode, options)();
  return subgraph;
}

/** Validate every field and stage each replacement before mutating a saved definition. */
export function prepareSubgraphWidgetValues(
  subgraph: SubgraphWithNodes,
  createNode: ((type: string | undefined) => ComfyNode | null) | null | undefined,
  options: SubgraphWidgetRebindOptions,
): () => void {
  const replacements = new Map<ComfyNode, unknown[]>();
  if (!Array.isArray(subgraph.nodes)) return () => {};
  if (typeof createNode !== 'function') {
    throw new Error('Current node factory is unavailable for widget rebinding.');
  }

  const boundaryNamesByNode = indexSubgraphBoundaryWidgetNames(subgraph);

  for (const node of subgraph.nodes) {
    if (!hasOrderedWidgetValues(node)) {
      continue;
    }
    const liveNode = createNode(firstNonemptyComfyNodeType(node));
    if (!liveNode) {
      if (options.unavailableNode === 'preserve') continue;
      throw new Error(`Node type '${firstNonemptyComfyNodeType(node)}' is unavailable.`);
    }
    const liveWidgets = checkedComfyNodeWidgets(liveNode);
    const boundaryNames = boundaryNamesByNode.get(comfyNodeIdText(node)) ?? new Set<string>();
    const persistedByName = decodeSerializedWidgetValues(
      node,
      liveWidgets,
      boundaryNames,
      options.historicalWidgetNames?.(node) ?? null,
      options.unidentifiedValues ?? 'error',
    );
    replacements.set(
      node,
      rebuildWidgetValues(
        liveWidgets,
        persistedByName,
        (name) => options.ownedValue?.(node, name) ?? false,
      ),
    );
  }
  return () => {
    for (const [node, values] of replacements) setOrderedWidgetValues(node, values);
  };
}

/** Decode a canonical saved array using the field identities stored beside it. */
function decodeSerializedWidgetValues(
  node: ComfyNode,
  liveWidgets: readonly ComfyWidget[],
  includedLinkedNames: ReadonlySet<string>,
  historicalWidgetNames: readonly string[] | null,
  unidentifiedValues: 'error' | 'discard',
): Map<string, unknown> {
  const persisted = hasOrderedWidgetValues(node) ? orderedWidgetValues(node) : [];
  const candidates = serializedWidgetNameCandidates(
    node,
    liveWidgets,
    persisted,
    includedLinkedNames,
    historicalWidgetNames,
  );
  if (
    !candidates.some((names) => names.length > 0) &&
    persisted.length &&
    linkedWidgetNames(node).size
  ) {
    return new Map();
  }

  let firstError: Error | null = null;
  for (const names of candidates) {
    try {
      return decodeNamedWidgetValues(node, liveWidgets, names, persisted, 'error');
    } catch (error: unknown) {
      if (!firstError && error instanceof Error) firstError = error;
    }
  }
  if (unidentifiedValues === 'discard' && candidates[0]) {
    return decodeNamedWidgetValues(node, liveWidgets, candidates[0], persisted, 'discard');
  }
  throw (
    firstError ??
    new Error(`Serialized node '${optionalComfyNodeId(node) ?? ''}' has no widget identities.`)
  );
}

/** Decode one candidate widget order and require complete positional consumption. */
function decodeNamedWidgetValues(
  node: ComfyNode,
  liveWidgets: readonly ComfyWidget[],
  names: readonly string[],
  persisted: readonly unknown[],
  unidentifiedValues: 'error' | 'discard',
): Map<string, unknown> {
  const values = new Map<string, unknown>();
  let valueIndex = 0;
  let companionValuesRemaining = Math.max(0, persisted.length - names.length);

  for (const name of names) {
    if (valueIndex >= persisted.length) {
      throw new Error(
        `Serialized node '${optionalComfyNodeId(node) ?? ''}' is missing widget value '${name}'.`,
      );
    }
    values.set(name, persisted[valueIndex]);
    valueIndex += 1;

    const liveIndex = liveWidgets.findIndex((widget) => optionalComfyWidgetName(widget) === name);
    const companion = liveIndex >= 0 ? liveWidgets[liveIndex + 1] : null;
    if (
      companion &&
      !isSerializedWidget(companion) &&
      companionValuesRemaining > 0 &&
      valueIndex < persisted.length
    ) {
      const mode = persisted[valueIndex];
      if (isComfySeedModeControl(companion) && isSeedMode(mode))
        values.set(comfyWidgetName(companion), mode);
      valueIndex += 1;
      companionValuesRemaining -= 1;
    }
  }

  if (valueIndex !== persisted.length && unidentifiedValues === 'error') {
    throw new Error(
      `Serialized node '${optionalComfyNodeId(node) ?? ''}' has positional widget values without stable names.`,
    );
  }
  return values;
}

/** Return viable same-snapshot and versioned widget orders without conflating them. */
function serializedWidgetNameCandidates(
  node: ComfyNode,
  liveWidgets: readonly ComfyWidget[],
  persisted: readonly unknown[],
  includedLinkedNames: ReadonlySet<string>,
  historicalWidgetNames: readonly string[] | null,
): string[][] {
  const sameSnapshotNames = readSerializedInputWidgetNames(node);
  const currentNames = filterLinkedWidgetNames(node, includedLinkedNames, sameSnapshotNames);
  const historicalNames = uniqueWidgetNames(node, historicalWidgetNames ?? []);
  const historicalLocalNames = filterLinkedWidgetNames(node, includedLinkedNames, historicalNames);
  const liveNames = liveWidgets.filter(isSerializedWidget).map((widget) => comfyWidgetName(widget));
  const liveLocalNames = filterLinkedWidgetNames(node, includedLinkedNames, liveNames);
  const evidencedLiveNames = hasCurrentLayoutEvidence(liveWidgets, historicalNames, persisted)
    ? [liveLocalNames, liveNames]
    : [];
  const currentIdentitiesAreComplete = liveWidgets
    .filter(isSerializedWidget)
    .every((widget) => sameSnapshotNames.includes(comfyWidgetName(widget)));
  const ordered = currentIdentitiesAreComplete
    ? [...evidencedLiveNames, currentNames, historicalLocalNames, historicalNames]
    : [historicalLocalNames, historicalNames, ...evidencedLiveNames, currentNames];
  return ordered.filter(
    (names, index) => ordered.findIndex((candidate) => arraysEqual(candidate, names)) === index,
  );
}

/** Detect values authored against a newer live layout than the embedded definition. */
function hasCurrentLayoutEvidence(
  liveWidgets: readonly ComfyWidget[],
  historicalNames: readonly string[],
  persisted: readonly unknown[],
): boolean {
  const serializedWidgets = liveWidgets.filter(isSerializedWidget);
  const currentWidgets = liveWidgets.length === persisted.length ? liveWidgets : serializedWidgets;
  if (historicalNames.length === 0 || currentWidgets.length !== persisted.length) return false;
  return currentWidgets.some((widget, index) => {
    if (historicalNames.includes(comfyWidgetName(widget))) return false;
    const value = persisted[index];
    const pickerValues = comfyWidgetOptions(widget)?.values;
    return (
      Object.is(value, currentComfyWidgetValue(widget)) ||
      (Array.isArray(pickerValues) && pickerValues.some((option) => Object.is(option, value)))
    );
  });
}

/** Read every widget identity serialized directly beside the positional values. */
function readSerializedInputWidgetNames(node: ComfyNode): string[] {
  const names: string[] = [];
  for (const input of node == null ? [] : checkedComfyNodeInputs(node)) {
    const name =
      input != null && hasTextInputWidgetName(input) && comfyInputWidget(input).name.trim()
        ? comfyInputWidget(input).name.trim()
        : '';
    if (!name) {
      continue;
    }
    if (names.includes(name)) {
      throw new Error(
        `Serialized node '${optionalComfyNodeId(node) ?? ''}' has duplicate widget name '${name}'.`,
      );
    }
    names.push(name);
  }
  return names;
}

/** Filter one historical widget order through serialized graph-link ownership. */
function filterLinkedWidgetNames(
  node: ComfyNode,
  includedLinkedNames: ReadonlySet<string>,
  historicalNames: readonly string[],
): string[] {
  const names = uniqueWidgetNames(node, historicalNames);
  const inputs = checkedComfyNodeInputs(node);
  return names.filter((name) => {
    const linkedInput = inputs.find(
      (input) => optionalComfyInputWidgetName(input)?.trim() === name,
    );
    return optionalComfySocketLink(linkedInput) == null || includedLinkedNames.has(name);
  });
}

/** Normalize one widget order and reject ambiguous duplicate identities. */
function uniqueWidgetNames(node: ComfyNode, rawNames: readonly string[]): string[] {
  const names: string[] = [];
  for (const rawName of rawNames) {
    const name = rawName.trim();
    if (!name) continue;
    if (names.includes(name)) {
      throw new Error(
        `Serialized node '${optionalComfyNodeId(node) ?? ''}' has duplicate widget name '${name}'.`,
      );
    }
    names.push(name);
  }
  return names;
}

/** Compare two widget identity sequences without coercing their values. */
function arraysEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((name, index) => name === right[index]);
}

/** Build the complete current array while applying portable values only by name. */
function rebuildWidgetValues(
  liveWidgets: readonly ComfyWidget[],
  persistedByName: ReadonlyMap<string, unknown>,
  ownedValue: (widgetName: string) => boolean,
): unknown[] {
  return liveWidgets.map((widget) => {
    if (!widget) {
      return null;
    }
    const persisted = persistedByName.get(comfyWidgetName(widget));
    const kept =
      isValidPersistedWidgetValue(widget, persisted) ||
      (persisted !== undefined && persisted !== null && ownedValue(comfyWidgetName(widget)));
    return (isSerializedWidget(widget) || isComfySeedModeControl(widget)) && kept
      ? cloneWidgetValue(persisted)
      : readCurrentWidgetValue(widget);
  });
}

/** Reject absent or stale picker choices so the current host supplies its default. */
function isValidPersistedWidgetValue(widget: ComfyWidget, value: unknown): boolean {
  if (value === undefined || value === null) return false;
  const pickerValues = comfyWidgetOptions(widget)?.values;
  return !Array.isArray(pickerValues) || pickerValues.some((option) => Object.is(option, value));
}

/** Return widget identities whose authoritative values arrive through graph links. */
function linkedWidgetNames(node: ComfyNode): Set<string> {
  return new Set(
    checkedComfyNodeInputs(node)
      .filter((input) => optionalComfySocketLink(input) != null)
      .map((input) => comfyInputWidgetName(input)?.trim() ?? '')
      .filter(Boolean),
  );
}
