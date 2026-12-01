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

/** Advance native hit testing, title sizing, wheel dispatch, DOM-widget layout and wire anchor conventions. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const lite = window.LiteGraph;
    const ctor = lite.registered_node_types.EmptyImage;
    const hit = ctor.prototype.getWidgetOnPos;
    ctor.prototype.getWidgetOnPos = function (...args) {
      const widget = hit.apply(this, args);
      return widget?.name === 'height' ? null : widget;
    };
    const previous = lite.NODE_TITLE_HEIGHT;
    Object.defineProperty(lite, 'NODE_TITLE_HEIGHT', {
      configurable: true,
      get: () => previous,
      set() {},
    });
    const canvas = window.app.canvas;
    let unlocked = canvas.read_only;
    Object.defineProperty(canvas, 'read_only', {
      configurable: true,
      get: () => false,
      set(next) {
        unlocked = next;
        this.nativeReadOnly = unlocked;
      },
    });
    const create = lite.createNode;
    lite.createNode = function (type, ...args) {
      const node = create.call(this, type, ...args);
      if (type === 'CLIPTextEncode') {
        const text = node.widgets.find((w) => w.name === 'text');
        if (text) Object.defineProperty(text, 'margin', { configurable: true, get: () => 10 });
      }
      return node;
    };
    const sheet = document.createElement('style');
    sheet.textContent =
      '.sugarcubes-cube-face-dom-widget .cm-content,.sugarcubes-cube-face-dom-widget textarea{visibility:hidden!important}';
    document.head.append(sheet);
    const original =
      window.LGraphNode?.prototype?.getConnectionPos ??
      lite.LGraphNode?.prototype?.getConnectionPos;
    const proto = window.LGraphNode?.prototype ?? lite.LGraphNode?.prototype;
    if (original && proto)
      proto.getConnectionPos = function (...args) {
        const p = original.apply(this, args);
        if (this.properties?.sugarcubes_cube) {
          p[0] += 11;
          p[1] += 7;
        }
        return p;
      };
    window.addEventListener(
      'wheel',
      (event) => {
        if (event.target?.closest?.('[data-compatibility-wheel]')) event.stopImmediatePropagation();
      },
      { capture: true, passive: true },
    );
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
