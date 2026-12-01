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

/** Native changes to menu entries, context-menu row ownership and the default conversion chord. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const canvas = window.app.canvas;
    const current = canvas.getNodeMenuOptions;
    let producer = current;
    const translated = new WeakMap();
    Object.defineProperty(canvas, 'getNodeMenuOptions', {
      configurable: true,
      get() {
        if (!translated.has(producer)) {
          const native = producer;
          translated.set(native, function (...args) {
            return native.apply(this, args).filter((x) => x?.content !== 'Save Cube');
          });
        }
        return translated.get(producer);
      },
      set(next) {
        producer = next;
      },
    });
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'e') {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      true,
    );
    const update = () => {
      for (const item of document.querySelectorAll('.p-contextmenu-item,.p-menuitem')) {
        if (item.textContent?.trim() === 'Pin') {
          item.hidden = true;
          item.style.setProperty('display', 'none', 'important');
        }
      }
    };
    new MutationObserver(update).observe(document.body, { subtree: true, childList: true });
    update();
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
