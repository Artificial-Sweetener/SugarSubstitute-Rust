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
/** Adapt recognized Comfy Vue controls without replacing their value or connection owners. */
import { isTransientComfyWidget } from '../../graph/ComfyWidgetPersistence.js';
import {
  mountedVueComponent,
  mountedVueProps,
  mountedVueModelWriter,
  type ComfyMountedVNode,
} from '../../surface/ComfyMountedComponent.js';
import { mountedCardNodeData } from '../../surface/ComfyNodeCardProps.js';
import { checkedComfyWidgetOptions } from '../../graph/ComfyWidgetOptions.js';
import { comfyProjectedWidget } from '../../surface/ComfyProjectedWidget.js';
import { assignComfyWidgetValue } from '../../graph/ComfyWidgetValue.js';
import {
  hasComfyWidgetCallback,
  invokeComfyWidgetValueCallback,
} from '../../graph/ComfyWidgetChange.js';
import { comfyVueComponent } from '../../core/ComfyVueComponents.js';
import { mountedVueTree } from '../../core/ComfyVueMount.js';
import {
  COMFY_NODE_HEADER_CLASS,
  COMFY_CARD_ACTIONS,
  COMFY_NODE_CARD,
} from '../../core/ComfyNodeCardLandmarks.js';
import { isRecord } from '../../types/common.js';
import type { UnknownRecord } from '../../types/common.js';
import { findVueComponents, resolveVueElement } from '../../surface/ComfyVueTree.js';
import { FORWARDED_FIELD_ATTRIBUTE } from '../../surface/ComfyForwardedFieldLists.js';
import type { EditorField } from '../application/EditorField.js';
import type { PresetValue } from '../domain/UserPreset.js';
import { copySavablePresetValue } from '../domain/PresetCodec.js';
import type { NativeAdvancedInputControl } from '../../surface/NativeAdvancedInputControl.js';
import { projectedWidgetValue } from '../../surface/NativeProjectedWidgetEdits.js';
import { readNativeEditorModelInputs } from './NativeEditorModelInputs.js';
import type { NativeEditorModelInput } from './NativeEditorModelInputs.js';
import { nativeDimensionLimits, nativeDimensionTargets } from './NativeDimensionFieldMetadata.js';
import type { DimensionField } from '../application/CanvasDimensionFields.js';

export interface NativeEditorField extends EditorField, Pick<DimensionField, 'limits' | 'targets'> {
  readonly element: HTMLElement;
}
export interface NativeEditorCard {
  readonly root: HTMLElement;
  readonly nodeType: string;
  readonly title: string;
  readonly fields: readonly NativeEditorField[];
  readonly modelInputs: readonly NativeEditorModelInput[];
  readonly header: HTMLElement | null;
  readonly advanced: NativeAdvancedInputControl | null;
}
const components = new Map<string, EditorField['kind']>([
  [comfyVueComponent.widgetNumber, 'number'],
  [comfyVueComponent.widgetNumberInput, 'number'],
  [comfyVueComponent.widgetNumberSlider, 'number'],
  [comfyVueComponent.widgetToggleSwitch, 'boolean'],
  [comfyVueComponent.widgetSelect, 'combo'],
  [comfyVueComponent.widgetSelectDefault, 'combo'],
  [comfyVueComponent.widgetText, 'string'],
  [comfyVueComponent.widgetTextarea, 'string'],
  // Newer Comfy gives an integer declared as a colour its picker; the value stays that integer.
  [comfyVueComponent.widgetColorPicker, 'number'],
]);

/** Resolve a positively identified node component and only its own standard widget descendants. */
export function readNativeEditorCard(
  root: HTMLElement,
  graph: () => unknown = () => null,
): NativeEditorCard | null {
  const mount = projectedEditorCardMount(root);
  if (!mount) return null;
  const record: UnknownRecord = isRecord(mount) ? mount : {};
  const vnode = findVueComponents(mountedVueTree(record), comfyVueComponent.graphNode).find(
    (vnode) => resolveVueElement(vnode) === root,
  );
  const instance = vnode == null ? {} : mountedVueComponent(vnode);
  const props = mountedVueProps(instance);
  const data = mountedCardNodeData(props);
  if (typeof data.type !== 'string') return null;
  const metadata = [data.widgets, data.sugarcubesEditorWidgets].flatMap((value: unknown) =>
    Array.isArray(value) ? value.filter(isRecord) : [],
  );
  const fields: NativeEditorField[] = [];
  const widgetContainers = findVueComponents(vnode, comfyVueComponent.nodeWidgets)
    .map(resolveVueElement)
    .filter((element): element is HTMLElement => element?.closest(COMFY_NODE_CARD) === root);
  // Fields forwarded from another node are drawn in their own lists inside the card.
  const forwarded = root.querySelector<HTMLElement>('.sugarcubes-forwarded-fields');
  const trees: unknown[] = [vnode, forwarded ? mountedVueTree(forwarded) : null];
  for (const [component, kind] of components) {
    for (const child of trees.flatMap((tree) => findVueComponents(tree, component))) {
      const field = readField(
        child,
        root,
        kind,
        widgetContainers,
        graph,
        metadata,
        component === comfyVueComponent.widgetColorPicker,
      );
      if (field && !fields.some((existing) => existing.name === field.name)) fields.push(field);
    }
  }
  const hasOwnedWidgets = Array.isArray(data.sugarcubesEditorWidgets);
  const declared = hasOwnedWidgets ? data.sugarcubesEditorWidgets : data.widgets;
  if (Array.isArray(declared))
    for (const widget of declared) {
      if (!isRecord(widget) || fields.some((field) => field.name === widget.name)) continue;
      const field = readUnrenderedField(widget, root, hasOwnedWidgets, graph);
      if (field) fields.push(field);
    }
  // Preserve authored order regardless of Vue's traversal direction or nested wrapper components.
  const names = Array.isArray(declared)
    ? declared.filter(isRecord).map((widget) => widget.name)
    : [];
  fields.sort((left, right) => names.indexOf(left.name) - names.indexOf(right.name));
  const own = <T extends HTMLElement>(selector: string): T | null =>
    [...root.querySelectorAll<T>(selector)].find(
      (element) => element.closest(COMFY_NODE_CARD) === root,
    ) ?? null;
  const header = own(COMFY_NODE_HEADER_CLASS);
  return {
    root,
    nodeType: data.type,
    title: typeof data.title === 'string' ? data.title : data.type,
    fields,
    modelInputs: readNativeEditorModelInputs(declared, fields),
    header,
    advanced: readAdvancedControl(
      data.sugarcubesAdvancedInputs,
      own(COMFY_CARD_ACTIONS.advancedInputs),
    ),
  };
}

/** Restrict editor actions to the shared native-card mounts owned by masonry and Cube faces. */
export function projectedEditorCardMount(root: HTMLElement): HTMLElement | null {
  return root.closest<HTMLElement>(
    '.sugarcubes-cube-face__native-card-mount.sugarcubes-native-node-card',
  );
}

/** Prefer the exact native disclosure owner, retaining Comfy's public button for ordinary graph cards. */
function readAdvancedControl(
  value: unknown,
  button: HTMLButtonElement | null,
): NativeAdvancedInputControl | null {
  if (
    isRecord(value) &&
    typeof value.shown === 'function' &&
    typeof value.setShown === 'function'
  ) {
    const shown = value.shown,
      setShown = value.setShown;
    return {
      shown: () => shown.call(value) === true,
      setShown: (next) => {
        setShown.call(value, next);
      },
    };
  }
  if (!button) return null;
  return {
    shown: () => button.textContent?.includes('Hide') ?? false,
    setShown: (next) => {
      if (next !== (button.textContent?.includes('Hide') ?? false)) button.click();
    },
  };
}

/** Retain the native emitter and re-read dynamic constraints at every command execution. */
function readField(
  vnode: ComfyMountedVNode,
  root: HTMLElement,
  kind: EditorField['kind'],
  containers: readonly HTMLElement[],
  graph: () => unknown,
  metadata: readonly UnknownRecord[],
  colorPicker: boolean,
): NativeEditorField | null {
  const instance = mountedVueComponent(vnode);
  const props = mountedVueProps(instance);
  const widget = comfyProjectedWidget(instance);
  const element = resolveVueElement(vnode),
    writeModel = mountedVueModelWriter(instance);
  if (
    !element ||
    element.closest(COMFY_NODE_CARD) !== root ||
    typeof widget.name !== 'string' ||
    widget.name === 'control_after_generate' ||
    !writeModel
  )
    return null;
  const options = (): UnknownRecord => checkedComfyWidgetOptions(widget);
  if (colorPicker && !holdsIntegerColor(options())) return null;
  // A forwarded field is known to the card by the name it stands in for.
  const name =
    element
      .closest('[' + FORWARDED_FIELD_ATTRIBUTE + ']')
      ?.getAttribute(FORWARDED_FIELD_ATTRIBUTE) ?? widget.name;
  // Comfy normalizes component widget props and removes extension metadata from that copy.
  const owner = metadata.find((candidate) => candidate.name === name) ?? widget;
  const disabled = (): boolean => {
    const constraints = options();
    const input = element.querySelector<HTMLInputElement | HTMLTextAreaElement>('input,textarea');
    return (
      !root.isConnected ||
      element.closest(COMFY_NODE_CARD) !== root ||
      props.disabled === true ||
      props.readonly === true ||
      constraints.disabled === true ||
      constraints.readonly === true ||
      input?.disabled === true ||
      // A dropdown that takes no typing still takes a choice.
      (kind !== 'combo' && input?.readOnly === true)
    );
  };
  const read = (): unknown => props.modelValue;
  return {
    name,
    kind,
    limits: () => nativeDimensionLimits(owner),
    targets: () => nativeDimensionTargets(owner, graph()),
    element: fieldRow(element, containers) ?? element,
    read,
    disabled,
    write: (value: PresetValue): boolean => {
      if (disabled()) return false;
      const next = normalizeValue(kind, value, options(), widget.spec);
      if (next === undefined) return false;
      writeModel(next);
      // The existing promoted-widget lease observes native edit events after Vue callbacks settle.
      element.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
  };
}

/** Apply declared advanced controls through the same data callback used by Comfy's NodeWidgets. */
function readUnrenderedField(
  widget: UnknownRecord,
  root: HTMLElement,
  owned: boolean,
  graph: () => unknown,
): NativeEditorField | null {
  if (
    typeof widget.name !== 'string' ||
    widget.name === 'control_after_generate' ||
    (!owned && !Array.isArray(widget.spec) && !isRecord(widget.spec))
  )
    return null;
  const options = (): UnknownRecord => checkedComfyWidgetOptions(widget);
  if (options().canvasOnly === true || isTransientComfyWidget(widget)) return null;
  const kind: EditorField['kind'] | null =
    widget.type === 'number' || (widget.type === 'color' && holdsIntegerColor(options()))
      ? 'number'
      : widget.type === 'toggle'
        ? 'boolean'
        : widget.type === 'combo'
          ? 'combo'
          : ['text', 'string', 'customtext'].includes(String(widget.type))
            ? 'string'
            : owned && typeof widget.type === 'string' && hasComfyWidgetCallback(widget)
              ? 'json'
              : null;
  if (!kind) return null;
  const disabled = (): boolean =>
    !root.isConnected ||
    options().disabled === true ||
    options().readonly === true ||
    (isRecord(widget.slotMetadata) && widget.slotMetadata.linked === true);
  return {
    name: widget.name,
    kind,
    limits: () => nativeDimensionLimits(widget),
    targets: () => nativeDimensionTargets(widget, graph()),
    element: root,
    read: () => projectedWidgetValue(widget),
    disabled,
    write: (value) => {
      if (disabled() || !hasComfyWidgetCallback(widget)) return false;
      const next = normalizeValue(kind, value, options(), widget.spec);
      if (next === undefined) return false;
      assignComfyWidgetValue(widget, next);
      invokeComfyWidgetValueCallback(widget, next);
      root.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
  };
}

/** Tell a colour picker over an integer field from one holding a colour string. */
function holdsIntegerColor(options: UnknownRecord): boolean {
  return options.format === 'int';
}

/** Match native numeric setters' clamping while refusing incompatible or malformed values. */
function normalizeValue(
  kind: EditorField['kind'],
  value: PresetValue,
  options: UnknownRecord,
  spec: unknown,
): PresetValue | undefined {
  if (kind === 'json') return copySavablePresetValue(value);
  if (kind === 'boolean') return typeof value === 'boolean' ? value : undefined;
  if (kind === 'string') return typeof value === 'string' ? value : undefined;
  if (kind === 'combo')
    return typeof value === 'string' &&
      Array.isArray(options.values) &&
      options.values.includes(value)
      ? value
      : undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const integer =
    options.precision === 0 ||
    (isRecord(spec) && spec.type === 'INT') ||
    (Array.isArray(spec) && spec[0] === 'INT');
  if (integer && !Number.isInteger(value)) return undefined;
  const min = typeof options.min === 'number' ? options.min : -Infinity;
  const max = typeof options.max === 'number' ? options.max : Infinity;
  if (Number.isNaN(min) || Number.isNaN(max) || min > max) return undefined;
  const next = Math.min(max, Math.max(min, value));
  return Number.isFinite(next) && (!integer || Number.isInteger(next)) ? next : undefined;
}

/** Include labels and padding only within a positively identified native NodeWidgets row. */
function fieldRow(element: HTMLElement, containers: readonly HTMLElement[]): HTMLElement | null {
  for (const container of containers)
    for (const row of container.children)
      if (row instanceof HTMLElement && row !== element && row.contains(element)) return row;
  return null;
}
