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
/** Extend exact native seed popovers while Comfy retains ownership of its generation mode controls. */
import { mountedVueComponent, mountedVueProps } from '../ComfyMountedComponent.js';
import { checkedComfyWidgetOptions } from '../../graph/ComfyWidgetOptions.js';
import { comfyProjectedWidget } from '../ComfyProjectedWidget.js';
import { comfyVueComponent } from '../../core/ComfyVueComponents.js';
import { COMFY_VALUE_CONTROL, COMFY_NODE_CARD } from '../../core/ComfyNodeCardLandmarks.js';
import { HostSurfaceObserver } from '../../core/HostSurfaceObserver.js';
import { findNativeNodeVNode, findVueComponents, resolveVueElement } from '../ComfyVueTree.js';
import { readNativeWidgetMount } from '../NativeWidgetMountBoundary.js';
import {
  ComfyNativeSeedControlAdapter,
  type NativeSeedControl,
  type NativeSeedReuseResolver,
} from './ComfyNativeSeedControl.js';
import { createNativeSeedReuseRow } from './NativeSeedReuseRow.js';

/** Attach one restore action to the popup identified by the originating seed button's aria-controls. */
export class NativeSeedMenuHost {
  readonly #adapter: ComfyNativeSeedControlAdapter;
  #observer: HostSurfaceObserver | null = null;
  #pending: {
    button: HTMLButtonElement;
    root: HTMLElement | null;
    control: NativeSeedControl;
  } | null = null;
  #popup: HTMLElement | null = null;
  #row: HTMLButtonElement | null = null;
  #closing = false;

  /** Resolve native fields at their explicit interaction boundary, independently of themed styling. */
  constructor(
    app: unknown,
    private readonly document: Document,
    reuse: NativeSeedReuseResolver,
    private readonly reportError: (error: unknown) => void,
  ) {
    this.#adapter = new ComfyNativeSeedControlAdapter(app, reuse);
  }

  /** Observe identified popup surfaces without intercepting Comfy's native mode-button click. */
  setup(): void {
    if (this.#observer) return;
    this.document.addEventListener('click', this.#click, true);
    this.#observer = new HostSurfaceObserver(
      this.document.body,
      '[role="dialog"]',
      (changes) => {
        for (const change of changes) {
          if (change.kind === 'removed' && change.element === this.#popup) this.#retire();
          else if (change.kind !== 'removed') this.#mount(change.element);
        }
      },
      { content: true },
    );
  }

  /** Close captured native popovers before graph replacement and retire their restore actions. */
  close(): void {
    const button = this.#pending?.button;
    const open = this.#popup?.isConnected && button?.getAttribute('aria-expanded') === 'true';
    this.#retire();
    if (open && button?.isConnected) {
      this.#closing = true;
      try {
        button.click();
        button.focus({ preventScroll: true });
      } finally {
        this.#closing = false;
      }
    }
  }

  /** Release native input and popup subscriptions at host teardown. */
  dispose(): void {
    this.close();
    this.#observer?.disconnect();
    this.#observer = null;
    this.document.removeEventListener('click', this.#click, true);
    this.#adapter.endBatch();
  }

  /** Capture only recognized native seed buttons while preserving their original mode and popup behavior. */
  readonly #click = (event: MouseEvent): void => {
    if (this.#closing || !(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>(`button${COMFY_VALUE_CONTROL}`);
    if (!button || button.disabled || button.closest('[data-sc-seed-box]')) return;
    try {
      const control = this.#control(button);
      if (control)
        this.#pending = {
          button,
          root: button.closest<HTMLElement>(`.sugarcubes-native-widget,${COMFY_NODE_CARD}`),
          control,
        };
    } catch (error: unknown) {
      this.reportError(error);
    }
  };

  /** Append once after the native lazy popup supplies its mode controls; unrelated dialogs stay untouched. */
  #mount(popup: HTMLElement): void {
    const pending = this.#pending;
    if (
      !pending ||
      popup.id !== pending.button.getAttribute('aria-controls') ||
      this.#row?.isConnected
    )
      return;
    const fixed = comfySeedModeOption(popup, 'fixed');
    const list = fixed?.row.parentElement;
    if (!fixed || !list || !comfySeedModeOption(popup, 'randomize')) return;
    const mode = comfySeedModeOption(popup, pending.control.readMode());
    if (mode && !mode.selected) mode.control.click();
    this.#popup = popup;
    this.#row = createNativeSeedReuseRow(
      this.document,
      fixed.row,
      pending.control.reuse?.readLast() === null || !pending.control.reuse,
      () => {
        if (pending !== this.#pending || pending.control.reuse?.readLast() == null) return;
        try {
          pending.control.reuse.reuse();
          // WidgetWithControl owns a local mode ref; its original radio updates that ref after the atomic restore.
          if (pending.control.readMode() === 'fixed') {
            fixed.control.click();
            this.close();
            const trigger = pending.button.isConnected
              ? pending.button
              : pending.root?.querySelector<HTMLButtonElement>(COMFY_VALUE_CONTROL);
            trigger?.focus({ preventScroll: true });
          }
        } catch (error: unknown) {
          this.reportError(error);
        }
      },
      () => this.close(),
    );
    list.append(this.#row);
  }

  /** Release captured DOM and widget references without changing a removed native popup. */
  #retire(): void {
    this.#row?.remove();
    this.#row = null;
    this.#popup = null;
    this.#pending = null;
  }

  /** Resolve standalone toolbar mounts directly and graph fields only through their actual Vue component. */
  #control(button: HTMLElement): NativeSeedControl | null {
    const standalone = button.closest<HTMLElement>('.sugarcubes-native-widget');
    if (standalone) return readNativeWidgetMount(standalone)?.seed ?? null;
    const card = button.closest<HTMLElement>(COMFY_NODE_CARD);
    if (!card) return null;
    const vnode = findNativeNodeVNode(card);
    this.#adapter.beginBatch();
    try {
      for (const component of findVueComponents(vnode, [
        comfyVueComponent.widgetNumber,
        comfyVueComponent.widgetNumberInput,
        comfyVueComponent.widgetNumberSlider,
      ])) {
        const owner = mountedVueComponent(component);
        const props = mountedVueProps(owner);
        const widget = comfyProjectedWidget(props);
        const element = resolveVueElement(component);
        if (!(element instanceof HTMLElement) || !element.contains(button)) continue;
        const options = checkedComfyWidgetOptions(widget);
        const precision = typeof options.precision === 'number' ? options.precision : null;
        const control = this.#adapter.read(widget, precision);
        if (control) return control;
      }
      return null;
    } finally {
      this.#adapter.endBatch();
    }
  }
}

/** One mode of Comfy's seed popup: the control that selects it and the row that presents it. */
export interface ComfySeedModeOption {
  readonly control: HTMLElement;
  readonly row: HTMLElement;
  readonly selected: boolean;
}

/**
 * Find a seed mode in Comfy's popup.
 *
 * Before Comfy 1.57 each mode is a radio input inside the label that presents it. From 1.57 the
 * modes are a radio group of buttons, each identified by its mode and seated beside its label.
 */
export function comfySeedModeOption(popup: ParentNode, mode: string): ComfySeedModeOption | null {
  const input = popup.querySelector<HTMLInputElement>(`input[type="radio"][value="${mode}"]`);
  if (input) {
    const label = input.closest<HTMLElement>(`label[for="${mode}"]`);
    return label ? { control: input, row: label, selected: input.checked } : null;
  }
  const button = [...popup.querySelectorAll<HTMLElement>('button[role="radio"]')].find((radio) =>
    radio.id.endsWith('-' + mode),
  );
  const row = button?.parentElement;
  return button && row
    ? { control: button, row, selected: button.getAttribute('aria-checked') === 'true' }
    : null;
}
