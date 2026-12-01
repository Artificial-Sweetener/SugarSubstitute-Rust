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

/** Change the installed host's user-data, class registration, prompt lowering and native add. */
window.addEventListener(
  'sugar-compatibility-arm',
  async () => {
    const { api } = await import('/scripts/api.js');
    const app = window.app,
      lite = window.LiteGraph;
    const guard = api.storeUserData,
      native = Object.getPrototypeOf(api).storeUserData;
    api.storeUserData = function (name, ...args) {
      const method = name.startsWith('subgraphs/SugarCompatibility-') ? native : guard;
      return method.call(this, name, ...args);
    };
    const register = lite.registerNodeType;
    lite.registerNodeType = function (name, ctor, ...args) {
      if (name === 'SubgraphBlueprint.SugarCompatibilityLegacy')
        ctor.comfyClass = 'HistoricalWrapper';
      return register.call(this, name, ctor, ...args);
    };
    const lower = app.graphToPrompt;
    app.graphToPrompt = async function (...args) {
      const prepared = await lower.apply(this, args);
      const [a, b] = this.graph._nodes;
      if (a?.title === 'First' && b?.title === 'Second') {
        const widths = [a, b].map(
          (n) =>
            Object.entries(prepared.output).find(
              ([id, x]) => id.startsWith(n.id + ':') && typeof x.inputs.width === 'number',
            )?.[1],
        );
        if (widths.every(Boolean)) widths[1].inputs.width = widths[0].inputs.width;
      }
      return prepared;
    };
    const canvas = app.canvas;
    const openSubgraph = canvas.openSubgraph;
    canvas.openSubgraph = function (child, ...args) {
      const parent = this.graph;
      const result = openSubgraph.call(this, child, ...args);
      this.setGraph(parent);
      return result;
    };
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
