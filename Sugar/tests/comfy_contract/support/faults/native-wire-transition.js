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
      'compatibility-native-wire-travel',
      ({ detail: { mode, canvas, layer } }) => {
        if (mode === 'route')
          canvas.linkRenderer.pathRenderer.buildLinearPath =
            canvas.linkRenderer.pathRenderer.buildSplinePath;
        if (mode === 'dpi') {
          const get = canvas.bgcanvas.getContext('2d').getTransform;
          canvas.bgcanvas.getContext('2d').getTransform = function () {
            const m = get.call(this);
            return m.translate(80, 60);
          };
        }
        if (mode === 'paint') layer?.classList.remove('ph-no-capture', 'isolate');
      },
      { once: true },
    );
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
