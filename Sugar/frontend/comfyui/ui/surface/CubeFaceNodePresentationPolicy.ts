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
/** Own transient native-node state used only while presenting Cube-face cards. */

import { comfyWidgetOptions } from '../graph/ComfyWidgetOptions.js';
import {
  comfyNodeCollapsed,
  rememberComfyFaceFlags,
  expandComfyFaceFlags,
} from '../graph/ComfyNodeFlags.js';
import {
  comfyWidgetName,
  comfyNodeWidgets,
  rememberComfyNodeWidgetProperty,
  setComfyNodeWidgets,
} from '../graph/ComfyNodeWidgets.js';
import { isRecord } from '../types/common.js';
import type { UnknownRecord } from '../types/common.js';
import type { ComfyNode } from '../types/graph.js';
import { findCubeFacePromptWidget } from './CubeFacePromptPolicy.js';
import {
  cubeFaceUnconsumedWidgets,
  cubeFacePresentedWidgets,
  cubeFaceRevealableWidgets,
  cubeFaceVisibleWidgets,
} from './CubeFaceWidgetPolicy.js';
import { isNativeWidgetPresented } from './NativeWidgetPresentation.js';
import { comfyAdvancedShown } from './ComfyWidgetDisclosure.js';
import { projectNativeWidgetOrigins } from './NativeWidgetOrigins.js';
import { isComfyAdvancedWidget, nativeAdvancedInputControl } from './NativeAdvancedInputControl.js';
import { copyableComfyField } from './ComfyNodeStateStore.js';

interface RememberedWidgetLabel {
  widget: Record<string, unknown>;
  owned: boolean;
  value: unknown;
}

/** Match the compact native bottom margin above ordinary Cube-face widget stacks. */
export const CUBE_FACE_WIDGET_PADDING = 6;
const PROMPT_WIDGET_TOP_PADDING = 2;

/** Resolve balanced compact padding while preserving multiline prompt placement. */
export function cubeFaceNodeWidgetStartY(node: ComfyNode): number {
  return findCubeFacePromptWidget(node) ? PROMPT_WIDGET_TOP_PADDING : CUBE_FACE_WIDGET_PADDING;
}

/** Create safe Comfy Vue render data with only controls still owned by the node. */
export function createCubeFaceNodeData(
  nodeData: UnknownRecord,
  node: ComfyNode,
  refresh: () => void = () => undefined,
  allowCollapse = true,
): UnknownRecord {
  const visibleNames = new Set(
    cubeFacePresentedWidgets(node).map((widget) => comfyWidgetName(widget)),
  );
  // A Comfy that offers its advanced disclosure from the card's own field list offers none for a
  // list without advanced fields. The fields the disclosure reveals stay in the list, where that
  // Comfy leaves them out itself while the disclosure is closed.
  const disclosed = cubeFaceRevealableWidgets(node).filter(isNativeWidgetPresented);
  const disclosedNames = new Set(disclosed.map((widget) => comfyWidgetName(widget)));
  const widgets = Array.isArray(nodeData.widgets)
    ? nodeData.widgets.filter(
        (widget: unknown) =>
          isRecord(widget) &&
          (visibleNames.has(String(widget.name)) ||
            (disclosedNames.has(String(widget.name)) &&
              isRecord(widget.options) &&
              widget.options.advanced === true)),
      )
    : // An older Comfy lends its field list as a guarded view; the card lists the node's own
      // fields in their order.
      disclosed
        .filter(
          (widget) => visibleNames.has(comfyWidgetName(widget)) || isComfyAdvancedWidget(widget),
        )
        .map((widget) => copyableComfyField(widget));
  return {
    ...nodeData,
    // Comfy copies the disclosure state into its node data when it hears of the change; the
    // card is drawn from the node as it is now.
    ...('showAdvanced' in nodeData ? { showAdvanced: comfyAdvancedShown(node) } : {}),
    flags: {
      ...(isRecord(nodeData.flags) ? nodeData.flags : {}),
      collapsed: allowCollapse && comfyNodeCollapsed(node),
    },
    inputs: [],
    outputs: [],
    widgets: projectNativeWidgetOrigins(node, widgets),
    sugarcubesEditorWidgets: cubeFaceUnconsumedWidgets(node)
      .filter(isNativeWidgetPresented)
      .map((widget) => copyableComfyField(widget)),
    sugarcubesAdvancedInputs: nativeAdvancedInputControl(node, refresh),
  };
}

/** Expose expanded slotless state during one native operation, then restore exact ownership. */
export function withCubeFaceNodePresentation<Result>(
  node: ComfyNode,
  operation: () => Result,
): Result {
  const restoreProperties = [
    rememberComfyFaceFlags(node),
    rememberComfyNodeWidgetProperty(node),
    rememberNodeProperty(node, 'widgets_start_y'),
    rememberNodeProperty(node, 'widgets_up'),
  ];
  setComfyNodeWidgets(node, cubeFaceUnconsumedWidgets(node).filter(isNativeWidgetPresented));
  const widgetLabels = applyDurableWidgetLabels(node);
  expandComfyFaceFlags(node);
  Reflect.set(node, 'widgets_up', true);
  Reflect.set(node, 'widgets_start_y', cubeFaceNodeWidgetStartY(node));
  try {
    return operation();
  } finally {
    restoreWidgetLabels(widgetLabels);
    for (const restore of restoreProperties) restore();
  }
}

/** Prefer a durable user-facing tooltip when a transient canvas label was lost. */
function applyDurableWidgetLabels(node: ComfyNode): RememberedWidgetLabel[] {
  const remembered: RememberedWidgetLabel[] = [];
  for (const widget of comfyNodeWidgets(node) ?? []) {
    const tooltip = comfyWidgetOptions(widget)?.tooltip;
    if (typeof tooltip !== 'string' || tooltip.trim() === '') continue;
    if (typeof widget.label === 'string' && widget.label !== comfyWidgetName(widget)) continue;
    remembered.push({
      widget,
      owned: Object.prototype.hasOwnProperty.call(widget, 'label'),
      value: widget.label,
    });
    widget.label = tooltip;
  }
  return remembered;
}

/** Restore widget labels without manufacturing persistent graph state. */
function restoreWidgetLabels(remembered: readonly RememberedWidgetLabel[]): void {
  for (const entry of remembered) {
    Reflect.set(entry.widget, 'label', entry.value);
    if (!entry.owned) Reflect.deleteProperty(entry.widget, 'label');
  }
}

/** Restore each native layout flag to its original value and ownership after rendering. */
function rememberNodeProperty(node: ComfyNode, key: 'widgets_start_y' | 'widgets_up'): () => void {
  const owned = Object.hasOwn(node, key);
  const value = node[key];
  return () => {
    Reflect.set(node, key, value);
    if (!owned) Reflect.deleteProperty(node, key);
  };
}

/** Return whether Comfy will present at least one real widget control. */
export function cubeFaceNodeHasVisibleWidgets(node: ComfyNode): boolean {
  return cubeFaceVisibleWidgets(node).length > 0;
}

/** Resolve whether a native card body has locally presented controls after shared fields move out. */
export function cubeFaceNodeHasPresentedWidgets(node: ComfyNode): boolean {
  return cubeFacePresentedWidgets(node).length > 0;
}
