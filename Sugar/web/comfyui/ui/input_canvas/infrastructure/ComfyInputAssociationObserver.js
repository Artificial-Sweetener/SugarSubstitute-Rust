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
/** Observe identified native connection, membership and configure lifecycles without value or DOM discovery. */
import { hasNativeGraphTopology } from '../../graph/ComfyGraphTopology.js';
import { NativeSubgraphChangeObserver } from '../../surface/NativeSubgraphChangeObserver.js';
import { getGraphNodes } from '../../graph/GraphQuery.js';
const configuring = new WeakMap();
const connecting = new WeakMap();
const removing = new WeakMap();
/** Share one wrapper per native slot and restore only the descriptor we replaced. */
function subscribe(table, target, name, read, listener) {
    const current = read();
    let tap = table.get(target);
    if (!tap || current !== tap.invoke) {
        const original = Object.getOwnPropertyDescriptor(target, name);
        if ((original && (!('value' in original) || !original.writable)) ||
            (!original && !Object.isExtensible(target)) ||
            (typeof current !== 'function' && (current != null || name === 'configure'))) {
            if (name === 'onRemoved')
                throw new Error('The Comfy input removal callback is unavailable.');
            return () => { };
        }
        const listeners = new Set();
        const invoke = (...args) => {
            // A native removal can replace its own callback during teardown.
            const removingCurrent = name === 'onRemoved' && read() === invoke;
            let success = false;
            try {
                const result = typeof current === 'function' ? current.apply(target, args) : undefined;
                success = true;
                return result;
            }
            finally {
                if (name === 'onRemoved' ? removingCurrent : success && read() === invoke) {
                    for (const notify of [...listeners])
                        if (listeners.has(notify))
                            notify();
                }
            }
        };
        const restore = () => {
            if (read() !== invoke)
                return;
            if (original)
                Object.defineProperty(target, name, original);
            else
                Reflect.deleteProperty(target, name);
        };
        Object.defineProperty(target, name, original
            ? { ...original, value: invoke }
            : { value: invoke, configurable: true, writable: true, enumerable: true });
        tap = { invoke, listeners, restore };
        table.set(target, tap);
    }
    const registered = tap;
    const notify = () => listener();
    registered.listeners.add(notify);
    return () => {
        if (!registered.listeners.delete(notify) || registered.listeners.size)
            return;
        if (table.get(target) === registered)
            table.delete(target);
        registered.restore();
    };
}
/** Release bound input state even when native removal throws. */
export function observeComfyInputRemoval(node, release) {
    return subscribe(removing, node, 'onRemoved', () => node.onRemoved, release);
}
/** Keep one graph's reversible native callback leases with its association lifecycle. */
export class ComfyInputAssociationObserver {
    graph;
    changed;
    #membership;
    #nodes = new Map();
    #stopConfigure;
    #active = true;
    /** Subscribe only to actual native topology operations and preserve their existing callbacks and receivers. */
    constructor(graph, changed) {
        this.graph = graph;
        this.changed = changed;
        this.#membership = hasNativeGraphTopology(graph)
            ? new NativeSubgraphChangeObserver(graph, () => {
                if (this.#active)
                    changed(true);
            }, (kind) => kind !== 'change')
            : null;
        try {
            this.#stopConfigure = subscribe(configuring, graph, 'configure', () => graph.configure, () => {
                if (this.#active)
                    changed(true);
            });
            this.reconcile();
        }
        catch (error) {
            this.dispose();
            throw error;
        }
    }
    /** Attach newly admitted nodes and retire removed handles after a real membership event. */
    reconcile() {
        if (!this.#active)
            return;
        const nodes = new Set(getGraphNodes(this.graph));
        for (const [node, stop] of this.#nodes)
            if (!nodes.has(node)) {
                stop();
                this.#nodes.delete(node);
            }
        for (const node of nodes) {
            if (this.#nodes.has(node))
                continue;
            this.#nodes.set(node, subscribe(connecting, node, 'onConnectionsChange', () => node.onConnectionsChange, () => {
                if (this.#active)
                    this.changed(false);
            }));
        }
    }
    /** Release all topology leases without disturbing callbacks installed by another native owner. */
    dispose() {
        this.#active = false;
        this.#membership?.dispose();
        this.#stopConfigure?.();
        for (const stop of this.#nodes.values())
            stop();
        this.#nodes.clear();
    }
}
