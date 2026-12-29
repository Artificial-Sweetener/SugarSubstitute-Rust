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
/** Resolve Comfy's authoritative seed mode through native and promoted widget boundaries. */
import { checkedComfyWidgetOptions } from '../../graph/ComfyWidgetOptions.js';
import { comfySubgraphPortName } from '../../graph/ComfySubgraphPorts.js';
import { checkedComfyNodeGraph } from '../../graph/ComfyNodeGraph.js';
import { comfyInputWidget, hasComfyInputWidget } from '../../graph/ComfyInputWidget.js';
import { announceComfyGraphChange, captureComfyGraphEdit } from '../../graph/ComfyGraphHistory.js';
import { commitComfyRecordWidgetEdit } from '../../graph/ComfyWidgetChange.js';
import { comfyNodeWidgets, findComfyWidgetRecord } from '../../graph/ComfyNodeWidgets.js';
import {
  canonicalLinkTargetId,
  comfyLinkTargetSlot,
  hasNumericLinkTargetSlot,
} from '../../graph/ComfyLinkEndpoints.js';
import { semanticFieldName } from '../../relations/domain/FieldMeaning.js';
import { comfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import { hasNativeNodeSubgraph, nativeNodeSubgraph } from '../../graph/ComfyNodeSubgraph.js';
import {
  nativePromotedInputLinks,
  hasNativeGraphNodes,
  nativeGraphNodes,
} from '../../graph/GraphQuery.js';
import { comfyRootGraph } from '../../graph/ComfyRootGraph.js';
import { nativeSubgraphDefinitions } from '../../graph/ComfySubgraphDefinitions.js';
import { isRecord } from '../../types/common.js';
import type { UnknownRecord } from '../../types/common.js';

import { isSeedMode, isComfySeedModeControl } from '../../graph/ComfySeedMode.js';
import type { SeedMode } from '../../graph/ComfySeedMode.js';
import type { SeedReuseControl, ExactSeedText } from '../../execution/domain/WorkflowSeed.js';

export type NativeSeedReuseResolver = (
  node: UnknownRecord,
  name: string,
) => SeedReuseControl | null;

export type NativeExactSeedResolver = (node: UnknownRecord, name: string) => ExactSeedText | null;

/**
 * Whose change a new seed mode is: the user's own edit, one undo step; part of a step that is
 * already open; or a shared seed taking or returning the field, which observers hear and the undo
 * history does not record.
 */
export type SeedModeChange = 'edit' | 'step' | 'shared';

export interface NativeSeedControl {
  readonly modes: readonly SeedMode[];
  readonly reuse?: SeedReuseControl;
  /** The exact digits of this seed, where its workflow records them. */
  readonly exact?: ExactSeedText;
  readMode(): SeedMode;
  /** Set the mode as the user's own edit, or for the owner of a wider change. */
  writeMode(mode: SeedMode, change?: SeedModeChange): void;
}

function hasSeedControl(name: string): boolean {
  const meaning = semanticFieldName(name);
  return meaning === 'seed' || meaning === 'variation_seed';
}

/** Resolve native numeric owners by scoped locator, retaining subgraph identity. */
export class ComfyNativeSeedControlAdapter {
  readonly #app: unknown;
  readonly #nodes = new Map<string, UnknownRecord>();

  /** Bind the application graph boundary without relying on browser globals. */
  constructor(
    app: unknown,
    private readonly reuse?: NativeSeedReuseResolver,
    private readonly exact?: NativeExactSeedResolver,
  ) {
    this.#app = app;
  }

  /** Index each live graph once per coalesced appearance batch. */
  beginBatch(): void {
    this.#nodes.clear();
    const app = isRecord(this.#app) ? this.#app : {};
    const seen = new Set<object>();
    const visit = (value: unknown): void => {
      if (!isRecord(value) || seen.has(value)) return;
      seen.add(value);
      if (hasNativeGraphNodes(value)) {
        for (const node of nativeGraphNodes(value)) {
          if (
            !isRecord(node) ||
            (typeof comfyNodeId(node) !== 'string' && typeof comfyNodeId(node) !== 'number')
          )
            continue;
          this.#nodes.set(`${String(value.id)}:${String(comfyNodeId(node))}`, node);
          if (value === app.graph) this.#nodes.set(String(comfyNodeId(node)), node);
          visit(nativeNodeSubgraph(node));
        }
      }
      const definitions = nativeSubgraphDefinitions(value);
      if (definitions) for (const graph of definitions.values()) visit(graph);
      visit(comfyRootGraph(value));
    };
    visit(app.graph);
  }

  /** Release graph references immediately after native discovery. */
  endBatch(): void {
    this.#nodes.clear();
  }

  /** Pair only integer editors with a validated host seed-mode control. */
  read(widget: unknown, precision: number | null): NativeSeedControl | null {
    if (!isRecord(widget) || typeof widget.name !== 'string') return null;
    const spec = isRecord(widget.spec) ? widget.spec : {};
    if (precision !== 0 && spec.type !== 'INT') return null;
    if (spec.control_after_generate === false) return null;
    const locator = widget.nodeLocatorId;
    const node = typeof locator === 'string' ? this.#nodes.get(locator) : undefined;
    if (!node) return null;
    const control = readNativeSeedControl(node, widget.name, spec.control_after_generate === true);
    if (!control) return null;
    const reuse = this.reuse?.(node, widget.name);
    const exact = this.exact?.(node, widget.name);
    return { ...control, ...(reuse ? { reuse } : {}), ...(exact ? { exact } : {}) };
  }
}

/** Share native promoted seed ownership with execution controls and relation coordination. */
export function readNativeSeedControl(
  node: UnknownRecord,
  name: string,
  allowFallback = false,
): NativeSeedControl | null {
  const owner = resolveNativeSeedOwner(node, name);
  if (!owner) return null;
  const linked = owner.widget.linkedWidgets;
  const candidates = Array.isArray(linked) ? linked : [];
  let control = candidates.find(isComfySeedModeControl);
  if (!control && (hasSeedControl(name) || allowFallback)) {
    const widgets = comfyNodeWidgets(owner.node);
    if (Array.isArray(widgets)) {
      const index = widgets.indexOf(owner.widget);
      const next = widgets[index + 1];
      if (isRecord(next) && next.name === 'control_after_generate' && isComfySeedModeControl(next))
        control = next;
    }
  }
  if (!isComfySeedModeControl(control)) return null;
  const options = checkedComfyWidgetOptions(control);
  const modes = Array.isArray(options.values) ? options.values.filter(isSeedMode) : [];
  const nativeControl = control;
  return {
    modes,
    readMode: () => (isSeedMode(nativeControl.value) ? nativeControl.value : 'fixed'),
    writeMode: (mode, change = 'edit') => {
      if (!modes.includes(mode) || nativeControl.value === mode) return;
      const graph = checkedComfyNodeGraph(owner.node);
      const write = () => commitComfyRecordWidgetEdit(owner.node, nativeControl, mode, 'value');
      if (change === 'edit') captureComfyGraphEdit(graph)(write);
      else write();
      if (change === 'shared') announceComfyGraphChange(graph);
    },
  };
}

/** Follow exposed subgraph inputs to the original widget and its linked execution control. */
export function resolveNativeSeedOwner(
  node: UnknownRecord,
  name: string,
  seen = new Set<object>(),
): { node: UnknownRecord; widget: UnknownRecord } | null {
  if (seen.has(node)) return null;
  seen.add(node);
  const widget = findComfyWidgetRecord(node, name);
  if (!isRecord(widget)) return null;
  if (Array.isArray(widget.linkedWidgets) && widget.linkedWidgets.some(isComfySeedModeControl))
    return { node, widget };
  const graph = hasNativeNodeSubgraph(node) ? nativeNodeSubgraph(node) : {};
  const inputNode = isRecord(graph.inputNode) ? graph.inputNode : {};
  const slot = Array.isArray(inputNode.slots)
    ? inputNode.slots.find(
        (value: unknown) => isRecord(value) && comfySubgraphPortName(value) === name,
      )
    : undefined;
  for (const link of nativePromotedInputLinks(graph, slot)) {
    if (!isRecord(link) || !hasNativeGraphNodes(graph)) continue;
    const target = nativeGraphNodes(graph).find(
      (value: unknown) =>
        isRecord(value) && String(comfyNodeId(value)) === String(canonicalLinkTargetId(link)),
    );
    if (!isRecord(target) || !Array.isArray(target.inputs) || !hasNumericLinkTargetSlot(link))
      continue;
    const input: unknown = target.inputs[comfyLinkTargetSlot(link)];
    const binding = isRecord(input) && hasComfyInputWidget(input) ? comfyInputWidget(input) : {};
    if (typeof binding.name !== 'string') continue;
    const resolved = resolveNativeSeedOwner(target, binding.name, seen);
    if (resolved) return resolved;
  }
  return { node, widget };
}
