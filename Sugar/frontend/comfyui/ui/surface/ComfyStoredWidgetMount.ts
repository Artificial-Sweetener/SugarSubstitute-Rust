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
/**
 * Give a field component Comfy draws from its widget value store a widget of its own.
 *
 * A Comfy that keeps its widgets in a value store hands each field component the widget's id
 * rather than its record, and the component reads name, options and seed mode from the store. A
 * field SugarCubes mounts on its own registers its widget there under a graph of its own, the way
 * Comfy registers the fields of a node preview, and clears that graph when it unmounts.
 */
import { isRecord, type UnknownRecord } from '../types/common.js';

let mounts = 0;

/** Tell whether a native field component takes a stored widget's id rather than its record. */
export function takesStoredWidget(component: unknown): boolean {
  return isRecord(component) && isRecord(component.props) && 'widgetId' in component.props;
}

/**
 * The seed mode control one render bound. A host mode choice reaches the control that was bound
 * when Comfy raised it, and only while that binding is still the field's current one.
 */
interface ControlBinding {
  readonly id: string;
  readonly control: UnknownRecord;
  readonly update: ((mode: unknown) => void) | null;
}

/** One mounted field's stored widget, with the seed mode control it carries. */
export class ComfyStoredWidgetMount {
  readonly #graphId = `sugarcubes-field-${++mounts}`;
  #stopControl: (() => void) | null = null;
  #control: ControlBinding | null = null;
  #writing = false;
  #disposed = false;
  #reportedNoActions = false;

  /** Bind Comfy's widget value store, which must offer registration, values and clearing. */
  constructor(
    private readonly store: UnknownRecord,
    private readonly report: (error: unknown) => void,
    private readonly current: () => boolean,
  ) {}

  /** Resolve the store's registration surface, or null where Comfy offers none. */
  static of(
    store: unknown,
    report: (error: unknown) => void,
    current: () => boolean = () => true,
  ): ComfyStoredWidgetMount | null {
    return isRecord(store) &&
      ['registerWidget', 'getWidget', 'setValue', 'clearGraph'].every(
        (method) => typeof store[method] === 'function',
      )
      ? new ComfyStoredWidgetMount(store, report, current)
      : null;
  }

  /** Store `widget` and its seed mode control, returning the props the field component takes. */
  props(widget: UnknownRecord): { widgetId: string; displayLabel: unknown } {
    if (this.#disposed || !this.current()) throw new Error('Comfy widget binding was retired.');
    const name = typeof widget.name === 'string' ? widget.name : 'value';
    const id = this.#id(name);
    const control = isRecord(widget.controlWidget) ? widget.controlWidget : null;
    let render: UnknownRecord = {};
    if (control) {
      const controlId = this.#id(`${name} control_after_generate`);
      this.#store(controlId, {
        name: `${name} control_after_generate`,
        type: 'combo',
        value: control.value,
        options: { values: ['fixed', 'increment', 'decrement', 'randomize'] },
      });
      this.#bindControl(controlId, control);
      render = { control: controlId };
    } else this.#control = null;
    this.#store(
      id,
      {
        name,
        type: widget.type,
        value: widget.value,
        label: widget.label,
        options: isRecord(widget.options) ? widget.options : {},
        ...(isRecord(widget.options) && widget.options.disabled === true ? { disabled: true } : {}),
      },
      render,
    );
    return { widgetId: id, displayLabel: widget.label };
  }

  /** Release every widget this field stored; a mode choice still in flight reaches no control. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#control = null;
    try {
      this.#stopControl?.();
    } finally {
      this.#stopControl = null;
      this.#call('clearGraph', this.#graphId);
    }
  }

  #id(name: string): string {
    return `${this.#graphId}:1:${encodeURIComponent(name)}`;
  }

  /** Register or refresh one widget; Comfy keeps a registered widget's value, so set it after. */
  #store(id: string, state: UnknownRecord, render: UnknownRecord = {}): void {
    this.#call('registerWidget', id, state, render);
    const stored = this.#call('getWidget', id);
    if (!isRecord(stored)) throw new Error('Comfy did not register the field widget.');
    if (!Object.is(stored.value, state.value)) {
      this.#writing = true;
      try {
        this.#call('setValue', id, state.value);
      } finally {
        this.#writing = false;
      }
    }
  }

  /** Keep the binding while the same control renders again; another control replaces it. */
  #bindControl(id: string, control: UnknownRecord): void {
    const current = this.#control;
    if (current?.id !== id || current.control !== control) {
      const update = control.update;
      this.#control = {
        id,
        control,
        update:
          typeof update === 'function'
            ? (mode) => Reflect.apply(update as (mode: unknown) => void, control, [mode])
            : null,
      };
    }
    this.#followControl();
  }

  /** Hand every mode the field's native control commits back to the seed's own owner. */
  #followControl(): void {
    if (this.#stopControl) return;
    const follow = this.store.$onAction;
    if (typeof follow !== 'function') {
      if (!this.#reportedNoActions) {
        this.#reportedNoActions = true;
        this.report(
          new Error(
            'Comfy’s widget value store reports no actions, so a seed mode chosen in a SugarCubes field does not reach its seed.',
          ),
        );
      }
      return;
    }
    const stop: unknown = Reflect.apply(follow, this.store, [
      (context: unknown) => {
        if (!isRecord(context) || context.name !== 'setValue' || this.#writing) return;
        const args = context.args;
        const raised = this.#control;
        if (!raised || !Array.isArray(args) || args[0] !== raised.id) return;
        const after = context.after;
        if (typeof after === 'function')
          Reflect.apply(after, context, [
            () => {
              // Comfy can settle the action after the field rebound or unmounted.
              if (this.#control === raised && this.current()) raised.update?.(args[1]);
            },
          ]);
      },
    ]);
    this.#stopControl =
      typeof stop === 'function' ? () => void Reflect.apply(stop, this.store, []) : null;
  }

  #call(method: string, ...args: unknown[]): unknown {
    const call = this.store[method];
    return typeof call === 'function' ? Reflect.apply(call, this.store, args) : undefined;
  }
}
