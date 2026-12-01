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

/** Change the native gallery event target, toolbar placement, URL vocabulary and canvas overlay origin. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const app = window.app;
    app.getPreviewFormatParam = () => '&native_format=webp;75';
    const sheet = document.createElement('style');
    sheet.textContent =
      '.image-preview .actions{right:39px!important}.sc-image-reveal-legacy{transform:translateX(21px)!important}';
    document.head.append(sheet);
    document.addEventListener(
      'click',
      (event) => {
        if (event.target?.closest?.('.image-preview [data-sc-image-reveal]'))
          event.stopImmediatePropagation();
      },
      true,
    );
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
