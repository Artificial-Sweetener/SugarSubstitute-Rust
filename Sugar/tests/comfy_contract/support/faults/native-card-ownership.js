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

/** Move the real Vue marker, native title wrapper, header landmarks and value-input type. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    document.querySelector('#vue-app')?.removeAttribute('data-v-app');
    function update() {
      for (const root of document.querySelectorAll('.lg-node')) {
        for (const header of root.querySelectorAll(
          '.lg-node-header,[data-testid^="node-header-"]',
        )) {
          header.classList.remove('lg-node-header');
          header.classList.add('native-node-heading');
          if (header.getAttribute('data-testid')?.startsWith('node-header-'))
            header.setAttribute('data-testid', 'native-node-heading');
        }
        for (const title of root.querySelectorAll('[data-testid="node-title"] .editable-text'))
          title.classList.replace('editable-text', 'native-editable-caption');
        for (const input of root.querySelectorAll(
          '[data-testid="node-widget"] input:not([type="checkbox"])',
        ))
          input.type = 'checkbox';
      }
    }
    new MutationObserver(update).observe(document.body, { subtree: true, childList: true });
    update();
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
