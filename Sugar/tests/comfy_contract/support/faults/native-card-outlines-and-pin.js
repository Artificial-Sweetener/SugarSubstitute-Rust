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
    const style = (css) => {
      const el = document.createElement('style');
      el.textContent = css;
      document.head.append(el);
    };
    window.addEventListener(
      'compatibility-selected-card-paint',
      () => style('[data-masonry-card] .lg-node{outline:4px solid rgb(192, 10, 83) !important}'),
      { once: true },
    );
    window.addEventListener(
      'compatibility-executing-card-paint',
      () =>
        style(
          '[data-masonry-card] .lg-node,[data-masonry-card] .lg-node > *{outline-color:transparent !important;border-color:transparent !important}',
        ),
      { once: true },
    );
    window.addEventListener(
      'compatibility-overrides-pin',
      ({ detail: pin }) => pin.style.setProperty('margin-top', '24px', 'important'),
      { once: true },
    );
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
