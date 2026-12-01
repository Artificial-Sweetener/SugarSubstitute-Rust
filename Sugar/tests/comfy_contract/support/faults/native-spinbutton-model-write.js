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
    window.addEventListener('compatibility-denoise-edit', ({ detail: nodeId }) => {
      const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      const field =
        '[data-sc-style-row]:has([data-sc-number-label="Denoise"]) input[role="spinbutton"]';
      Object.defineProperty(HTMLInputElement.prototype, 'value', {
        ...native,
        get() {
          const value = native.get.call(this);
          const owner = this.closest('.lg-node')?.dataset.nodeId;
          return owner === String(nodeId) && this.matches(field) && Number(value) === 0.45
            ? '0.35'
            : value;
        },
      });
    });
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
