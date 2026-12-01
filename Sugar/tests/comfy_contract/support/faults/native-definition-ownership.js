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

/** Change native configure dispatch, serialized socket identities and subgraph lookup shapes. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const host = window.app,
      lite = window.LiteGraph,
      graph = host.graph;
    const ui = host.extensions.find((e) => e.name === 'SugarCubes.UI'),
      after = ui.afterConfigureGraph;
    ui.afterConfigureGraph = function (...args) {
      if (host.canvas?.graph) return after.apply(this, args);
    };
    const load = host.loadGraphData;
    host.loadGraphData = function (workflow, ...rest) {
      for (const definition of workflow?.definitions?.subgraphs ?? []) {
        for (const node of definition.nodes ?? []) {
          if (node.type === 'EmptyLatentImage' && node.inputs?.[0]?.widget?.name === 'height') {
            const current = lite.createNode(node.type);
            node.inputs = current.serialize().inputs;
          }
        }
      }
      return load.call(this, workflow, ...rest);
    };
    const original = Object.getOwnPropertyDescriptor(graph, '_subgraphs');
    if (original?.configurable && 'value' in original) {
      let registry = original.value;
      const retired = new Map();
      Object.defineProperty(graph, '_subgraphs', {
        configurable: true,
        get() {
          return Object.getOwnPropertyDescriptor(this, 'subgraphs')?.value === undefined &&
            Object.hasOwn(this, 'subgraphs')
            ? retired
            : registry;
        },
        set(next) {
          registry = next;
        },
      });
    }
    const add = graph.add;
    graph.add = function (node, ...args) {
      const result = add.call(this, node, ...args);
      if (node?.properties?.sugarcubes_kind === 'cube_draft') {
        node.resolveSubgraphInputLinks = () => [];
        node.resolveSubgraphOutputLink = () => null;
      }
      return result;
    };
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
