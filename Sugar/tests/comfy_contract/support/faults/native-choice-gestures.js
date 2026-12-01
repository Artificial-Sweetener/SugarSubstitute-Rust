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

/** Vary the installed host's programmatic trigger, viewport spacing and option label shape. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const css = document.createElement('style');
    css.textContent =
      '[data-testid="widget-select-default-viewport"]{row-gap:15px!important;padding-top:11px!important}';
    document.head.append(css);
    const activate = HTMLElement.prototype.click;
    HTMLElement.prototype.click = function () {
      if (
        this.getAttribute('data-testid') === 'widget-select-default-trigger' &&
        this.getAttribute('aria-label') === 'Sampler'
      )
        return;
      return activate.call(this);
    };
    new MutationObserver(() => {
      for (const option of document.querySelectorAll('[role="option"][textvalue="heun"]')) {
        if (option.querySelector('[data-native-option-icon]')) continue;
        const icon = document.createElement('span');
        icon.setAttribute('data-native-option-icon', '');
        icon.hidden = true;
        icon.textContent = 'Native option icon';
        option.prepend(icon);
      }
    }).observe(document.body, { childList: true, subtree: true });
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
