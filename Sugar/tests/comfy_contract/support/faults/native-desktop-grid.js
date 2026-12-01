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

/** Simulate host-owned opaque background rendering and changed node bounds in the native draw pass. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const c = window.app.canvas,
      draw = c.draw;
    c.draw = function (...args) {
      const clear = Object.getOwnPropertyDescriptor(this, 'clear_background_color');
      if (clear?.get && this.clear_background_color === 'transparent') {
        Object.defineProperty(this, 'clear_background_color', { ...clear, get: () => '#13283b' });
      }
      return draw.apply(this, args);
    };
    const lite = window.LiteGraph,
      create = lite.createNode;
    let ordinal = 0;
    lite.createNode = function (type, ...args) {
      const n = create.call(this, type, ...args);
      if (type === 'EmptyImage') {
        let p = n,
          descriptor;
        while (p && !descriptor) {
          descriptor = Object.getOwnPropertyDescriptor(p, 'boundingRect');
          p = Object.getPrototypeOf(p);
        }
        if (descriptor?.get) {
          const original = descriptor.get;
          const dx = (++ordinal % 2 ? 1 : -1) * 2000;
          Object.defineProperty(n, 'boundingRect', {
            configurable: true,
            get() {
              const b = Array.from(original.call(n));
              b[0] += dx;
              return b;
            },
          });
        }
      }
      return n;
    };
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
