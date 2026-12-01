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
    window.addEventListener('compatibility-active-thumbnail', ({ detail: { canvas, other } }) => {
      other.imageIndex = 0;
      const previous = Object.getOwnPropertyDescriptor(canvas, 'selected_nodes');
      queueMicrotask(() => {
        if (previous) Object.defineProperty(canvas, 'selected_nodes', previous);
        else Reflect.deleteProperty(canvas, 'selected_nodes');
      });
      Object.defineProperty(canvas, 'selected_nodes', {
        configurable: true,
        get: () => ({ [other.id]: other }),
      });
    });
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
