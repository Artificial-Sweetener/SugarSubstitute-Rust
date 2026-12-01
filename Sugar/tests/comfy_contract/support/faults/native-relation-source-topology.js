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
      'compatibility-relation-slot',
      ({ detail: { node, weights, input } }) => {
        node.disconnectInput(input);
        weights.connect(0, node, input);
      },
    );
    window.addEventListener('compatibility-relation-title', ({ detail }) => {
      detail.title = 'Wrong root';
    });
    window.addEventListener('compatibility-relation-row', ({ detail: { widget } }) => {
      if (typeof widget.y === 'number') widget.y += 39;
      else widget.last_y = (widget.last_y ?? 0) + 39;
    });
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
