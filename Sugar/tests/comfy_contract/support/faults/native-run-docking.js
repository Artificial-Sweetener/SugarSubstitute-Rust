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

/** Simulate native theme rules that reserve the wrong width and strand hidden controls. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const style = document.createElement('style');
    style.textContent = `
   .actionbar-container .sc-overrides-toolbar{max-width:240px!important}
   [data-testid="legacy-topbar-container"][data-sc-empty-run-content]{display:flex!important;min-width:58px!important}
   html:root[data-sc-substitute-frame][data-sc-queue-docked] body .side-bar-panel + .p-splitter-gutter{display:flex!important;width:7px!important}
   html[data-compatibility-released-run] .actionbar [data-testid="queue-button"]{visibility:hidden!important}
 `;
    document.head.append(style);
    let floatingFrame = false;
    new MutationObserver(() => {
      const root = document.documentElement;
      if (
        root.hasAttribute('data-sc-substitute-frame') &&
        localStorage.getItem('Comfy.MenuPosition.Docked') === 'false'
      )
        floatingFrame = true;
      if (floatingFrame && !root.hasAttribute('data-sc-substitute-frame'))
        root.setAttribute('data-compatibility-released-run', '');
    }).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-sc-substitute-frame'],
    });
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
