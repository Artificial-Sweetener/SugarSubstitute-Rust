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

/** Native search rows move to a semantic option landmark and Vue publishes ordinary types first. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    function refresh() {
      for (const row of document.querySelectorAll('[data-testid="result-item"]')) {
        row.setAttribute('data-testid', 'node-search-option');
        for (const category of row.querySelectorAll('[data-sugarcubes-picker-result-type]')) {
          category.textContent = 'SugarCubes / Unspecified';
          category.removeAttribute('data-sugarcubes-picker-result-type');
        }
        for (const title of row.querySelectorAll('[data-sugarcubes-picker-model-title]')) {
          const signature = JSON.parse(
            title.getAttribute('data-sugarcubes-model-title-signature') || '{}',
          );
          title.textContent = signature.nameText || title.textContent;
          title.removeAttribute('data-sugarcubes-picker-model-title');
        }
      }
    }
    const extension = window.app.extensions.find(
      (e) => e.name?.startsWith('SugarCubes.') && e.beforeRegisterVueAppNodeDefs,
    );
    if (extension) {
      const original = extension.beforeRegisterVueAppNodeDefs;
      extension.beforeRegisterVueAppNodeDefs = function (defs, ...rest) {
        const result = original.call(this, defs, ...rest);
        defs.sort(
          (a, b) =>
            Number(a.name.startsWith('SugarCubes.Cube.')) -
            Number(b.name.startsWith('SugarCubes.Cube.')),
        );
        return result;
      };
    }
    new MutationObserver(refresh).observe(document.body, { childList: true, subtree: true });
    refresh();
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
