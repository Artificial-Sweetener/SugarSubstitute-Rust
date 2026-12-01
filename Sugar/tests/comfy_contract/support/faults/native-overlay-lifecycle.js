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

/** Vary the real LiteGraph methods in the disposable frontend. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const { LGraphNode, LGraphGroup } = window.LiteGraph;
    const app = window.app,
      canvas = app.canvas;
    const clean = Object.getPrototypeOf(app).clean;
    app.clean = function (...args) {
      return clean.apply(this, args);
    };
    const connect = LGraphNode.prototype.connect;
    LGraphNode.prototype.connect = function (slot, target, ...args) {
      if (this.title === 'Left' && target?.title === 'Right') return null;
      return connect.call(this, slot, target, ...args);
    };
    const collapse = LGraphNode.prototype.collapse;
    LGraphNode.prototype.collapse = function (...args) {
      if (this.title === 'Left') return;
      return collapse.apply(this, args);
    };
    const draw = canvas.draw;
    canvas.draw = function (front, back, ...args) {
      if (!front || !back) return draw.call(this, front, back, ...args);
      const original = this.onDrawBackground;
      this.onDrawBackground = undefined;
      try {
        return draw.call(this, front, back, ...args);
      } finally {
        this.onDrawBackground = original;
      }
    };
    const open = canvas.openSubgraph;
    canvas.openSubgraph = function (graph, ...args) {
      const parent = this.graph;
      const value = open.call(this, graph, ...args);
      this.setGraph(parent);
      return value;
    };
    const resize = LGraphGroup.prototype.resize;
    LGraphGroup.prototype.resize = function (w, h) {
      return resize.call(this, this.title === 'Managed resize witness' && w === 515 ? 480 : w, h);
    };
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
