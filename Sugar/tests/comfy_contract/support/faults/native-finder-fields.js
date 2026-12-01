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
    const original = new WeakMap();
    window.addEventListener('compatibility-finder-bind', ({ detail: graph }) => {
      original.set(graph, Object.getOwnPropertyDescriptor(graph, 'id'));
      Object.defineProperty(graph, 'id', { configurable: true, value: 'shared-host-graph' });
    });
    window.addEventListener('compatibility-finder-bound', ({ detail: graph }) => {
      const saved = original.get(graph);
      if (saved) Object.defineProperty(graph, 'id', saved);
      else delete graph.id;
    });
    for (const name of ['input', 'change']) {
      document.addEventListener(
        name,
        (e) => {
          if (
            e.target instanceof Element &&
            e.target.closest('[data-compatibility-finder] [data-masonry-card]')
          )
            e.stopImmediatePropagation();
        },
        true,
      );
    }
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
