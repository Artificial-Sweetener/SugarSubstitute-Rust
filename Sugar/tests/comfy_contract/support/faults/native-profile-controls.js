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

/** Pin the native palette, intercept an open choice's key and route preset operations to a single default account. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const css = document.createElement('style');
    css.textContent =
      ':root{--sc-accent-color:#110022!important}.p-checkbox.p-checkbox-checked:active .p-checkbox-box{background:#110022!important;border-color:#110022!important}';
    document.head.append(css);
    window.addEventListener(
      'keydown',
      (event) => {
        if (
          event.key === 'Escape' &&
          [...document.querySelectorAll('.p-select-overlay,[role=listbox]')].some(
            (x) => x.getClientRects().length,
          )
        ) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      },
      true,
    );
    const api = window.app.api;
    const fetch = api.fetchApi;
    api.fetchApi = function (path, ...args) {
      if (!decodeURIComponent(String(path)).includes('/userdata/sugar/presets.json'))
        return fetch.call(this, path, ...args);
      const user = this.user;
      this.user = 'default';
      try {
        return fetch.call(this, path, ...args);
      } finally {
        this.user = user;
      }
    };
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
