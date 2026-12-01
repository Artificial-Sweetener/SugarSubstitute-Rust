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
    window.addEventListener('compatibility-graph-callbacks', ({ detail: graph }) => {
      const previous = graph.onNodeRemoved;
      graph.onNodeRemoved = function (...args) {
        previous.apply(this, args);
      };
    });
    window.addEventListener(
      'compatibility-new-runtime-canvas',
      ({ detail }) => {
        detail.h.canvas = detail.old;
      },
      { once: true },
    );
    window.addEventListener(
      'compatibility-history-finish',
      () => {
        window.app.canvas.onAfterChange = () => {};
      },
      { once: true },
    );
    document.body.addEventListener('drop', (e) => {
      if (e.dataTransfer?.files[0]?.name === 'compatibility-swatch.png')
        window.app.dragOverNode = null;
    });
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
