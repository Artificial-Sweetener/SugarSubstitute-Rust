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
import { isRecord } from '../types/common.js';
let mounts = 0;
/** Tell whether a native field component takes a stored widget's id rather than its record. */
export function takesStoredWidget(component) {
    return isRecord(component) && isRecord(component.props) && 'widgetId' in component.props;
}
/** One mounted field's stored widget, with the seed mode control it carries. */
export class ComfyStoredWidgetMount {
    store;
    #graphId = `sugarcubes-field-${++mounts}`;
    #stopControl = null;
    #controlId = null;
    #controlUpdate = null;
    #writing = false;
    /** Bind Comfy's widget value store, which must offer registration, values and clearing. */
    constructor(store) {
        this.store = store;
    }
    /** Resolve the store's registration surface, or null where Comfy offers none. */
    static of(store) {
        return isRecord(store) &&
            ['registerWidget', 'getWidget', 'setValue', 'clearGraph'].every((method) => typeof store[method] === 'function')
            ? new ComfyStoredWidgetMount(store)
            : null;
    }
    /** Store `widget` and its seed mode control, returning the props the field component takes. */
    props(widget) {
        const name = typeof widget.name === 'string' ? widget.name : 'value';
        const id = this.#id(name);
        const control = isRecord(widget.controlWidget) ? widget.controlWidget : null;
        let render = {};
        if (control) {
            const controlId = this.#id(`${name} control_after_generate`);
            this.#store(controlId, {
                name: `${name} control_after_generate`,
                type: 'combo',
                value: control.value,
                options: { values: ['fixed', 'increment', 'decrement', 'randomize'] },
            });
            this.#controlUpdate =
                typeof control.update === 'function'
                    ? (mode) => Reflect.apply(control.update, control, [mode])
                    : null;
            this.#followControl(controlId);
            render = { control: controlId };
        }
        this.#store(id, {
            name,
            type: widget.type,
            value: widget.value,
            label: widget.label,
            options: isRecord(widget.options) ? widget.options : {},
            ...(isRecord(widget.options) && widget.options.disabled === true ? { disabled: true } : {}),
        }, render);
        return { widgetId: id, displayLabel: widget.label };
    }
    /** Release every widget this field stored. */
    dispose() {
        this.#stopControl?.();
        this.#stopControl = null;
        this.#call('clearGraph', this.#graphId);
    }
    #id(name) {
        return `${this.#graphId}:1:${encodeURIComponent(name)}`;
    }
    /** Register or refresh one widget; Comfy keeps a registered widget's value, so set it after. */
    #store(id, state, render = {}) {
        this.#call('registerWidget', id, state, render);
        const stored = this.#call('getWidget', id);
        if (isRecord(stored) && !Object.is(stored.value, state.value)) {
            this.#writing = true;
            try {
                this.#call('setValue', id, state.value);
            }
            finally {
                this.#writing = false;
            }
        }
    }
    /** Hand every mode the field's native control commits back to the seed's own owner. */
    #followControl(controlId) {
        this.#controlId = controlId;
        if (this.#stopControl)
            return;
        const follow = this.store.$onAction;
        if (typeof follow !== 'function')
            return;
        const stop = Reflect.apply(follow, this.store, [
            (context) => {
                if (!isRecord(context) || context.name !== 'setValue' || this.#writing)
                    return;
                const args = context.args;
                if (!Array.isArray(args) || args[0] !== this.#controlId)
                    return;
                const after = context.after;
                if (typeof after === 'function')
                    Reflect.apply(after, context, [() => this.#controlUpdate?.(args[1])]);
            },
        ]);
        this.#stopControl =
            typeof stop === 'function' ? () => void Reflect.apply(stop, this.store, []) : null;
    }
    #call(method, ...args) {
        const call = this.store[method];
        return typeof call === 'function' ? Reflect.apply(call, this.store, args) : undefined;
    }
}
