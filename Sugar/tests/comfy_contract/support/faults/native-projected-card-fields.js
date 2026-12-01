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

/** Change native card landmarks, widget encapsulation and the stored layout lock on the fault host. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const root = document.querySelector('#vue-app');
    root?.removeAttribute('data-v-app');
    const type = window.LiteGraph.registered_node_types.EmptyLatentImage;
    const pin = type.prototype.pin;
    if (typeof pin === 'function')
      type.prototype.pin = function (next) {
        const result = pin.call(this, next);
        this.flags = { ...this.flags, locked: this.flags.pinned, pinned: false };
        return result;
      };
    const sheet = document.createElement('style');
    sheet.textContent =
      '[data-compatibility-projection] [data-testid=node-widget]:nth-child(2){display:none!important}';
    document.head.append(sheet);
    function update() {
      for (const card of document.querySelectorAll('[data-compatibility-projection] .lg-node')) {
        for (const row of card.querySelectorAll('[data-testid=node-widget]')) {
          if (card.textContent?.toLowerCase().includes('denoise') && row.querySelector('input'))
            row.style.setProperty('display', 'none', 'important');
        }
        for (const header of card.querySelectorAll('.lg-node-header'))
          header.classList.replace('lg-node-header', 'native-node-heading');
        for (const btn of card.querySelectorAll('[data-testid=advanced-inputs-button]'))
          btn.dataset.testid = 'node-advanced-disclosure';
        for (const input of card.querySelectorAll('input[type=text],textarea')) {
          const shell = document.createElement('span');
          input.replaceWith(shell);
          shell.attachShadow({ mode: 'open' }).append(input);
        }
      }
    }
    new MutationObserver(update).observe(document.body, { subtree: true, childList: true });
    update();
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
