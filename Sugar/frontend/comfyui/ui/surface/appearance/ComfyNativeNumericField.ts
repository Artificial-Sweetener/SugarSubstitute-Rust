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
/** Adapt recognized Comfy numeric components to their native reactive value owner. */
import {
  mountedVueComponent,
  mountedVueProps,
  mountedVueModelWriter,
  mountedVuePostWatcher,
  mountedVueProxy,
  type ComfyMountedVNode,
} from '../ComfyMountedComponent.js';
import { checkedComfyWidgetOptions } from '../../graph/ComfyWidgetOptions.js';
import { comfyProjectedWidget } from '../ComfyProjectedWidget.js';
import { comfyVueComponent } from '../../core/ComfyVueComponents.js';
import {
  findVueComponents,
  mountedComponentSubtree,
  resolveVueComponentElement,
  vueTreeElement,
} from '../ComfyVueTree.js';
import type { NumericSliderSpec } from './NumericSliderPresentation.js';

export interface NativeNumericField extends NumericSliderSpec {
  row: HTMLElement;
  container: HTMLElement;
  spinner: HTMLElement;
  input: HTMLInputElement;
  increment: HTMLButtonElement | null;
  decrement: HTMLButtonElement | null;
  rangeFill: HTMLElement | null;
  hasNativeSlider: boolean;
  readValue(): number | null;
  disabled(): boolean;
  writeValue(value: number): void;
  subscribe(listener: () => void): () => void;
}

/** Accept only known native numeric widgets and their own input component within this row. */
export function readNativeNumericField(
  row: HTMLElement,
  widgetVNode: ComfyMountedVNode,
): NativeNumericField | null {
  const component = mountedVueComponent(widgetVNode);
  const props = mountedVueProps(component);
  const widget = comfyProjectedWidget(props);
  if (typeof widget.name !== 'string') return null;
  const numericVNode = [
    ...findVueComponents(widgetVNode, comfyVueComponent.scrubableNumberInput),
    ...findVueComponents(widgetVNode, comfyVueComponent.inputNumber),
  ].find((vnode) => {
    const element = resolveVueComponentElement(vnode);
    return element !== null && row.contains(element);
  });
  const numeric = numericVNode == null ? {} : mountedVueComponent(numericVNode);
  const numericProps = mountedVueProps(numeric);
  const tree = mountedComponentSubtree(numeric);
  const proxy = mountedVueProxy(numeric);
  const writeModel = mountedVueModelWriter(numeric);
  const subscribe = mountedVuePostWatcher(proxy);
  const spinner = vueTreeElement(tree);
  if (!(spinner instanceof HTMLElement) || !writeModel || !subscribe) return null;
  const input = spinner.querySelector<HTMLInputElement>('input[role="spinbutton"]');
  const layout = row.querySelector<HTMLElement>('[data-sc-style-layout]');
  const container = layout?.lastElementChild;
  if (!input || !(container instanceof HTMLElement) || !container.contains(spinner)) return null;
  const options = checkedComfyWidgetOptions(widget);
  const precision = finite(options.precision);
  const readValue = (): number | null => finite(numericProps.modelValue);
  return {
    name: widget.name,
    label: typeof widget.label === 'string' ? widget.label : widget.name,
    precision,
    ...(options.presentation === 'spinner-slider' ? { presentation: 'spinner-slider' } : {}),
    minimum: finite(numericProps.min) ?? finite(options.min) ?? 0,
    maximum: finite(numericProps.max) ?? finite(options.max) ?? 1,
    step:
      finite(numericProps.step) ??
      finite(options.step2) ??
      (precision !== null ? 10 ** -precision : 0.01),
    row,
    container,
    spinner,
    input,
    increment: spinner.querySelector<HTMLButtonElement>(
      '[data-testid="increment"], .p-inputnumber-increment-button',
    ),
    decrement: spinner.querySelector<HTMLButtonElement>(
      '[data-testid="decrement"], .p-inputnumber-decrement-button',
    ),
    rangeFill: spinner.querySelector<HTMLElement>(
      ':scope > .pointer-events-none.absolute.size-full',
    ),
    hasNativeSlider:
      findVueComponents(widgetVNode, comfyVueComponent.widgetNumberSlider).length > 0,
    readValue,
    disabled: () =>
      input.disabled ||
      input.readOnly ||
      numericProps.disabled === true ||
      numericProps.readonly === true,
    writeValue: (value) => writeModel(value),
    subscribe: (listener) =>
      subscribe(
        () => [readValue(), numericProps.disabled, numericProps.readonly],
        listener,
        'Comfy numeric value watcher returned an invalid disposer.',
      ),
  };
}

/** Narrow host numeric properties before using them as presentation geometry or values. */
function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
