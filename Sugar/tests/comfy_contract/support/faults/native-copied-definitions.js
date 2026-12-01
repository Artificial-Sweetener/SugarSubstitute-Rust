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

/** Model native clipboard lowering, registry cleanup, callback and inspector changes. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const app = window.app,
      graph = app.graph,
      lite = window.LiteGraph;
    const lower = app.graphToPrompt;
    app.graphToPrompt = async function (...args) {
      const result = await lower.apply(this, args);
      const roots = graph._nodes.filter((node) => node.properties?.sugarcubes_cube);
      if (roots.length === 2) {
        for (const [key, op] of Object.entries(result.output)) {
          if (key.startsWith(String(roots[1].id) + ':') && op.class_type === 'EmptyImage') {
            op.inputs.height = 32;
            op.inputs.width = 32;
          }
        }
      }
      return result;
    };
    const registry = graph.subgraphs;
    registry.delete = function (id) {
      if (this.has(id)) return false;
      return Map.prototype.delete.call(this, id);
    };
    const clear = graph.clear;
    graph.clear = function (...args) {
      if (this._nodes.some((n) => n.properties?.sugarcubes_cube) && this._nodes.length > 1)
        this.remove(this._nodes[0]);
      return clear.apply(this, args);
    };
    const serialize = graph.serialize;
    graph.serialize = function (...args) {
      const owner = this.onSerialize;
      try {
        this.onSerialize = null;
        return serialize.apply(this, args);
      } finally {
        this.onSerialize = owner;
      }
    };
    const create = lite.createNode;
    lite.createNode = function (type, ...args) {
      const node = create.call(this, type, ...args);
      if (type === 'EmptyImage' && node)
        Object.defineProperty(node, 'displayType', { value: 'SugarCube', configurable: true });
      return node;
    };
    // Model a new native clone whose dynamically assigned type becomes permanent on first rebind.
    const patched = new WeakSet();
    function instrument(node) {
      if (!node?.properties?.sugarcubes_cube || patched.has(node)) return;
      patched.add(node);
      const clone = node.clone;
      node.clone = function (...args) {
        const copy = clone.apply(this, args);
        if (!copy) return copy;
        let rebind = copy._internalConfigureAfterSlots;
        Object.defineProperty(copy, '_internalConfigureAfterSlots', {
          configurable: true,
          get() {
            const installed = rebind;
            return function (...args) {
              if (Object.hasOwn(this, 'type'))
                Object.defineProperty(this, 'type', {
                  configurable: false,
                  writable: true,
                  value: this.type,
                });
              return installed?.apply(this, args);
            };
          },
          set(next) {
            rebind = next;
          },
        });
        return copy;
      };
    }
    const add = graph.add;
    graph.add = function (node, ...args) {
      const result = add.call(this, node, ...args);
      instrument(node);
      return result;
    };
    for (const node of graph._nodes) instrument(node);
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
