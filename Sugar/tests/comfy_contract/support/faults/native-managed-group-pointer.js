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
    window.addEventListener(
      'compatibility-contained-motion',
      ({ detail: { canvas, single, a } }) => {
        if (single) {
          canvas.onNodeMoved = () => undefined;
          canvas.onAfterChange = () => undefined;
        } else {
          Object.defineProperty(canvas, 'selected_nodes', {
            configurable: true,
            get: () => ({ [a.id]: a }),
            set() {},
          });
          if (canvas.selectedItems?.delete)
            for (const n of [...canvas.selectedItems]) if (n !== a) canvas.selectedItems.delete(n);
        }
      },
    );
    window.addEventListener('compatibility-replaced-container', ({ detail }) =>
      detail.classList.remove('graph-canvas-container'),
    );
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
