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
    const proto = window.LiteGraph.LGraphNode.prototype,
      add = proto.addCustomWidget;
    proto.addCustomWidget = function (w) {
      const native = add.apply(this, arguments);
      if (String(w.name).endsWith(':File'))
        Object.defineProperty(native, 'label', {
          configurable: true,
          get: () => 'Changed native field',
          set() {},
        });
      return native;
    };
    window.addEventListener('compatibility-promoted-dimensions', () => {
      const cube = window.app.graph._nodes[0];
      const w = cube.widgets.find((w) => w.name === 'input.height');
      if (w) {
        const initial = w.value;
        Object.defineProperty(w, 'value', { configurable: true, get: () => initial, set() {} });
      }
    });
    window.addEventListener('compatibility-native-accessory', () => {
      const root = document.querySelector('[data-masonry-card]');
      const file = root?.querySelector('input[type=file]');
      if (file) file.click = () => {};
    });
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
