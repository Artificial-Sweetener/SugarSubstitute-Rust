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
 * A frontend changes how live combo values, catalog refreshes and seed modes are published, and
 * refuses the model search worker.
 */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    window.app.refreshComboInNodes = async () => {};
    window.app.reloadNodeDefs = async () => {};
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(script, options) {
        if (String(script).endsWith('/ModelSearchWorker.js'))
          throw new Error('The host refuses the model search worker');
        super(script, options);
      }
    };
    const lite = window.LiteGraph;
    const create = lite.createNode;
    lite.createNode = function (type, ...args) {
      const node = create.call(this, type, ...args);
      if (type === 'KSampler') {
        const widget = node.widgets?.find((w) => w.name === 'sampler_name');
        if (widget?.options) {
          const values = widget.options.values;
          const options = typeof values === 'function' ? values.call(widget, node) : values;
          if (Array.isArray(options))
            Object.defineProperty(widget.options, 'values', {
              configurable: true,
              get: () => options.slice().reverse(),
            });
        }
      }
      if (type === 'RandomNoise') {
        const mode = node.widgets?.find((w) => w.name === 'control_after_generate');
        if (mode) {
          let value = mode.value;
          Object.defineProperty(mode, 'value', {
            configurable: true,
            get: () => value,
            set(next) {
              value = next === 'increment' ? 'fixed' : next;
            },
          });
        }
      }
      if (node?.subgraph && /^[0-9a-f-]{36}$/i.test(type))
        Object.defineProperty(node, 'skip_subgraph_button', {
          configurable: true,
          get: () => true,
          set() {},
        });
      return node;
    };
    const canvas = window.app.canvas,
      open = canvas.openSubgraph;
    canvas.openSubgraph = function (graph, ...args) {
      const result = open.call(this, graph, ...args);
      for (const node of graph._nodes || []) {
        if (node.type !== 'CheckpointLoaderSimple') continue;
        const choice = node.widgets?.find((w) => w.name === 'ckpt_name');
        if (choice) {
          const retained = choice.value;
          Object.defineProperty(choice, 'value', {
            configurable: true,
            get: () => retained,
            set() {},
          });
        }
      }
      return result;
    };
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
