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

/** Vary installed card selectors, native action dispatch, and placement of the drawing surface. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    document.addEventListener(
      'click',
      (event) => {
        if (
          event.target?.closest?.(
            '[data-testid=subgraph-enter-button][aria-label="Edit Cube"],[data-compatibility-projection] [data-testid=node-collapse-button]',
          )
        )
          event.stopImmediatePropagation();
      },
      true,
    );
    const revise = () => {
      for (const el of document.querySelectorAll(
        '[data-compatibility-projection] [data-testid=node-inner-wrapper]',
      ))
        el.dataset.testid = 'node-inner-wrapper-v2';
      for (const button of document.querySelectorAll(
        '[data-compatibility-projection] [data-testid=subgraph-enter-button]',
      )) {
        button.dataset.testid = 'open-native-subgraph';
        const wrapper = button.parentElement;
        if (wrapper) {
          wrapper.classList.remove('isolate');
          wrapper.hidden = false;
          wrapper.style.removeProperty('display');
        }
      }
      if (document.querySelector('.sugarcubes-cube-editor-metadata')) {
        const canvas = document.querySelector('#graph-canvas-container > #graph-canvas');
        if (canvas) {
          const host = document.createElement('div');
          host.style.display = 'contents';
          canvas.before(host);
          host.append(canvas);
        }
      }
    };
    new MutationObserver(revise).observe(document.body, { childList: true, subtree: true });
    revise();
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
