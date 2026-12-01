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

/** Reproduce native tooltip retention, changed toolbar geometry, and a wrong parent selection. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const style = document.createElement('style');
    style.textContent =
      '[data-testid="selection-toolbox"] [aria-label="Manage optional nodes"]{padding:17px!important;background:rgb(14,27,38)!important}';
    document.head.append(style);
    let retained = false;
    new MutationObserver((changes) => {
      for (const tip of document.querySelectorAll('[role="tooltip"]')) {
        if (
          tip.textContent === 'Execution fixture Solid.' ||
          tip.textContent === 'Revised native Cube description'
        ) {
          const text = tip.querySelector('.p-tooltip-text,[data-pc-section="text"]') ?? tip;
          text.textContent = 'Native header replacement';
        }
      }
      for (const change of changes)
        for (const node of change.removedNodes) {
          if (
            retained ||
            !(node instanceof HTMLElement) ||
            node.getAttribute('role') !== 'tooltip' ||
            node.textContent !== 'No Color'
          )
            continue;
          retained = true;
          node.removeAttribute('id');
          node.style.cssText =
            'position:fixed;top:20px;left:20px;display:block;visibility:visible;opacity:1;pointer-events:none';
          document.body.append(node);
        }
    }).observe(document.body, { childList: true, subtree: true });
    document.addEventListener(
      'click',
      (event) => {
        if (
          !(event.target instanceof Element) ||
          !event.target.closest('[title="Back to parent graph"]')
        )
          return;
        const canvas = window.app.canvas;
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const other = canvas.graph?._nodes.find((n) => n.title === 'Parent selection witness');
            if (other) canvas.selectItems([other]);
          }),
        );
      },
      true,
    );
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
