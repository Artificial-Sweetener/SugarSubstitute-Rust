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
/** Adapt native Comfy dropdowns through their own reactive value and callback path. */
import {
  mountedVueComponent,
  mountedVueProps,
  mountedVueModelWriter,
  mountedVuePostWatcher,
  mountedVueProxy,
  type ComfyMountedVNode,
} from '../surface/ComfyMountedComponent.js';
import { mountedCardNodeData } from '../surface/ComfyNodeCardProps.js';
import { checkedComfyWidgetOptions } from '../graph/ComfyWidgetOptions.js';
import { comfyProjectedWidget } from '../surface/ComfyProjectedWidget.js';
import {
  allowedComfyChoices,
  comfyChoiceLabel,
  hasComfyChoiceValues,
} from '../surface/ComfyChoiceOptions.js';
import { comfySelectFrame, findComfySelectTrigger } from '../core/ComfyWidgetSelect.js';
import { comfyVueComponent } from '../core/ComfyVueComponents.js';
import { COMFY_NODE_CARD } from '../core/ComfyNodeCardLandmarks.js';
import { isRecord } from '../types/common.js';
import {
  ComfyNodeVNodeIndex,
  findVueComponents,
  resolveVueComponentElement,
} from '../surface/ComfyVueTree.js';
import { readNativeWidgetOrigins } from '../surface/NativeWidgetOrigins.js';
import { recognizeModelField } from './ModelFieldRecognition.js';
import type { ModelCatalogSnapshot } from './ModelCatalog.js';
import type { ModelPickerBinding } from './ModelPickerBinding.js';
import { readNativeWidgetMount } from '../surface/NativeWidgetMountBoundary.js';

/** Keep native popup and focus ownership until Comfy releases its active field. */
export interface ComfyModelFieldBinding extends ModelPickerBinding {
  readonly identity: object;
  enhancementReady(): boolean;
}

/**
 * Return only native fields mounted within the requested graph or projected node card.
 *
 * Callers reading many roots in one batch share `nodes` so the application tree is indexed once.
 */
export function readComfyModelFields(
  root: HTMLElement,
  snapshot: ModelCatalogSnapshot,
  nodes: ComfyNodeVNodeIndex = new ComfyNodeVNodeIndex(),
): readonly ComfyModelFieldBinding[] {
  const nodeVNode = nodes.resolve(root);
  if (!nodeVNode || resolveVueComponentElement(nodeVNode) !== root) return [];
  const component = mountedVueComponent(nodeVNode);
  const nodeProps = mountedVueProps(component);
  const nodeData = mountedCardNodeData(nodeProps);
  const classType = typeof nodeData.type === 'string' ? nodeData.type : '';
  const fields: ComfyModelFieldBinding[] = [];
  const selects = new Set(findVueComponents(nodeVNode, comfyVueComponent.widgetSelectDefault));
  for (const widgetRoot of root.querySelectorAll<HTMLElement>('.sugarcubes-native-widget')) {
    if (widgetRoot.closest(COMFY_NODE_CARD) !== root) continue;
    const mounted = readNativeWidgetMount(widgetRoot);
    if (mounted)
      for (const vnode of findVueComponents(mounted.vnode, comfyVueComponent.widgetSelectDefault))
        selects.add(vnode);
  }
  for (const vnode of selects) {
    const binding = readField(vnode, root, classType, snapshot, nodeData.widgets);
    if (binding) fields.push(binding);
  }
  return fields;
}

/** Validate native component identity before hiding or replacing any visible control. */
function readField(
  vnode: ComfyMountedVNode,
  root: HTMLElement,
  classType: string,
  snapshot: ModelCatalogSnapshot,
  projectedWidgets: unknown,
): ComfyModelFieldBinding | null {
  const component = mountedVueComponent(vnode);
  const props = mountedVueProps(component);
  const widget = comfyProjectedWidget(component);
  const options = checkedComfyWidgetOptions(widget);
  const native = resolveVueComponentElement(vnode);
  const trigger = findComfySelectTrigger(native);
  const anchor = comfySelectFrame(trigger);
  if (!anchor || anchor.closest(COMFY_NODE_CARD) !== root || typeof widget.name !== 'string')
    return null;
  if (!hasComfyChoiceValues(options)) return null;
  const readOptions = (): ReturnType<typeof checkedComfyWidgetOptions> =>
    checkedComfyWidgetOptions(comfyProjectedWidget(component));
  const readValues = (): string[] => allowedComfyChoices(readOptions());
  const values = readValues();
  const projectedWidget: unknown = Array.isArray(projectedWidgets)
    ? projectedWidgets.find((value: unknown) => isRecord(value) && value.name === widget.name)
    : undefined;
  const kind = recognizeModelField(
    snapshot,
    classType,
    widget.name,
    values,
    readNativeWidgetOrigins(isRecord(projectedWidget) ? projectedWidget : {}),
  );
  const writeModel = mountedVueModelWriter(component);
  const proxy = mountedVueProxy(component);
  const subscribe = mountedVuePostWatcher(proxy);
  const unsetValue = props.modelValue === null || props.modelValue === undefined;
  if (!kind || (typeof props.modelValue !== 'string' && !unsetValue) || !writeModel || !subscribe)
    return null;
  return {
    anchor,
    identity: props,
    kind,
    get options() {
      return readValues();
    },
    inputName: widget.name,
    ...(typeof widget.nodeLocatorId === 'string' ? { nodeLocator: widget.nodeLocatorId } : {}),
    label: typeof widget.label === 'string' ? widget.label : widget.name,
    optionLabel: (value) => comfyChoiceLabel(readOptions(), value),
    enhancementReady: () =>
      trigger?.getAttribute('aria-expanded') !== 'true' &&
      !anchor.contains(anchor.ownerDocument.activeElement),
    readValue: () => (typeof props.modelValue === 'string' ? props.modelValue : ''),
    disabled: () =>
      props.disabled === true ||
      props.readonly === true ||
      anchor.hasAttribute('readonly') ||
      trigger?.getAttribute('aria-disabled') === 'true',
    writeValue: (value) => {
      if (readValues().includes(value)) writeModel(value);
    },
    subscribe: (listener) =>
      subscribe(
        () => [props.modelValue, props.disabled, props.readonly, ...readValues()],
        listener,
        'Comfy model field watcher returned an invalid disposer.',
      ),
  };
}
