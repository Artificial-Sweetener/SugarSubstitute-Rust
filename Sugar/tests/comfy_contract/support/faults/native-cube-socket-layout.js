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
      'compatibility-slot-label',
      ({ detail: el }) =>
        el?.classList.replace('text-node-component-slot-text', 'native-port-label'),
      { once: true },
    );
    window.addEventListener(
      'compatibility-slot-pointer',
      ({ detail: el }) => {
        const rect = el.getBoundingClientRect();
        const block = (e) => {
          if (
            Math.abs(e.clientX - (rect.x + rect.width / 2)) < 12 &&
            Math.abs(e.clientY - (rect.y + rect.height / 2)) < 12
          ) {
            e.preventDefault();
            e.stopImmediatePropagation();
          }
        };
        window.addEventListener('pointerdown', block, true);
        window.addEventListener('mousedown', block, true);
      },
      { once: true },
    );
    window.addEventListener(
      'compatibility-slot-sync',
      ({ detail: el }) =>
        el.closest('.lg-slot').style.setProperty('transform', 'none', 'important'),
      { once: true },
    );
    window.addEventListener(
      'compatibility-masonry-identities',
      ({ detail: { owner, ids, local } }) =>
        owner
          .querySelector(
            '.lg-node[data-node-id="' + ids[0] + '"] [data-cube-node-id="' + local + '"]',
          )
          ?.removeAttribute('data-cube-node-id'),
      { once: true },
    );
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
