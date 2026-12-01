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

/** Simulate a host with scoped radio labels, a different native seed step and a hidden toolbar input. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const native = window.comfyAPI,
      valueControl = native.valueControl;
    const updated = {
      ...native,
      valueControl: {
        ...valueControl,
        computeNextControlledValue(widget, mode) {
          const next = valueControl.computeNextControlledValue(widget, mode);
          return mode === 'increment' ? next + 1 : next;
        },
      },
    };
    Object.defineProperty(window, 'comfyAPI', { configurable: true, value: updated });
    const update = () => {
      for (const popup of document.querySelectorAll('[role=dialog]')) {
        const label = popup.querySelector('label[for=fixed]');
        if (label) {
          const radio = popup.querySelector('input[type=radio][value=fixed]');
          if (radio) radio.id = 'scoped-native-fixed';
          label.htmlFor = 'scoped-native-fixed';
        }
        if (popup.querySelector('label[for=scoped-native-fixed]'))
          popup.querySelector('[data-sc-seed-option="reuse-last"]')?.remove();
      }
    };
    new MutationObserver(update).observe(document.body, { childList: true, subtree: true });
    update();
    const style = document.createElement('style');
    style.textContent =
      '.sc-overrides-toolbar [data-semantic=seed] input[role=spinbutton]{display:none!important}';
    document.head.append(style);
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
