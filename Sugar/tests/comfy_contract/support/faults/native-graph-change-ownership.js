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

window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    let reconnecting = false;
    window.addEventListener(
      'compatibility-native-reconnection',
      () => {
        reconnecting = true;
      },
      { once: true },
    );
    const proto = window.LiteGraph.LGraphNode.prototype,
      connect = proto.connect;
    proto.connect = function (slot, target, ...args) {
      if (reconnecting && this.title === 'Source' && target?.title === 'Filter') return null;
      return connect.call(this, slot, target, ...args);
    };
    window.addEventListener(
      'compatibility-native-output-reorder',
      ({ detail: graph }) => {
        const after = graph.afterChange;
        const authored = graph.outputs.slice();
        graph.afterChange = function (...args) {
          this.outputs.splice(0, this.outputs.length, ...authored);
          return after.apply(this, args);
        };
      },
      { once: true },
    );
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
