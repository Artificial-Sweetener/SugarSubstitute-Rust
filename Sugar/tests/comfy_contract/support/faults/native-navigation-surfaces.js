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

/** Native themes pin opacity, revive a built-in scrollbar, change toolbar/job labels and version preview settings. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const css = document.createElement('style');
    css.textContent =
      '#graph-canvas-container .minimap-main-container,#graph-canvas-container .lg-node{opacity:.4!important}.comfy-vue-side-bar-body .p-scrollpanel-bar-y{display:block!important}.comfy-vue-side-bar-body .p-scrollpanel-content,#tabpanel-all{scrollbar-width:auto!important}';
    document.head.append(css);
    const seen = new WeakSet();
    let initial = null;
    function update() {
      for (const button of document.querySelectorAll(
        '.actionbar-container button[aria-label="Cancel current run"]',
      )) {
        if (!initial) {
          initial = button.closest('.actionbar-container');
          continue;
        }
        if (button.closest('.actionbar-container') !== initial && !seen.has(button)) {
          seen.add(button);
          button.setAttribute('aria-label', 'Stop running prompt');
        }
      }
      for (const row of document.querySelectorAll(
        '[data-testid="job-assets-list"] .h-12 > div .flex-col',
      ))
        row.classList.replace('flex-col', 'native-job-caption');
    }
    new MutationObserver(update).observe(document.body, { subtree: true, childList: true });
    update();
    const api = window.app.api,
      fetch = api.fetchApi;
    api.fetchApi = function (path, init, ...rest) {
      if (String(path).endsWith('/prompt') && typeof init?.body === 'string') {
        const body = JSON.parse(init.body);
        if (body.extra_data && 'preview_method' in body.extra_data) {
          body.extra_data.execution_preview = body.extra_data.preview_method;
          delete body.extra_data.preview_method;
          init = { ...init, body: JSON.stringify(body) };
        }
      }
      return fetch.call(this, path, init, ...rest);
    };
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
