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

/** Change the upstream title landmark, native numeric input payload and virtualized row CSS. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const titles = () => {
      for (const title of document.querySelectorAll(
        '[data-compatibility-projection] [data-testid=node-title]',
      ))
        title.dataset.testid = 'native-title-label';
    };
    new MutationObserver(titles).observe(document.body, { subtree: true, childList: true });
    titles();
    document.addEventListener(
      'input',
      (e) => {
        if (
          e.target instanceof HTMLInputElement &&
          e.target.closest('[data-compatibility-projection]') &&
          e.target.value === '704'
        )
          e.target.value = '688';
      },
      true,
    );
    const style = document.createElement('style');
    style.textContent =
      '.sugarcubes-workflow-masonry__card .lg-node-widgets,.sugarcubes-workflow-masonry__card .lg-node-content{content-visibility:auto!important}';
    document.head.append(style);
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
