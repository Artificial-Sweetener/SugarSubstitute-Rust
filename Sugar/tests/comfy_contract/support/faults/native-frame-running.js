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

/** Present native progress outside its old toolbar and vary Run order, job loading and preferences. */
window.addEventListener(
  'sugar-compatibility-arm',
  async () => {
    const { api } = await import('/scripts/api.js');
    const app = window.app;
    const original = api.fetchApi;
    api.fetchApi = async function (path, ...args) {
      const response = await original.call(this, path, ...args);
      if (
        path === '/settings/Comfy.Queue.ShowRunProgressBar' &&
        response.ok &&
        (await response.clone().text()) === 'null'
      )
        return Response.json(false);
      return response;
    };
    const load = app.loadGraphData;
    app.loadGraphData = function (data, ...args) {
      if (args[2] && data?.nodes?.some((n) => n.title === 'Archived queue swatch'))
        return Promise.resolve();
      return load.call(this, data, ...args);
    };
    const leased = new Map();
    function refresh() {
      for (const run of document.querySelectorAll('.actionbar [data-testid="queue-button"]')) {
        const buttons = run.closest('.queue-button-group');
        if (buttons && !buttons.querySelector('[data-native-run-pending]')) {
          const waiting = document.createElement('button');
          waiting.disabled = true;
          waiting.hidden = true;
          waiting.dataset.nativeRunPending = '';
          buttons.prepend(waiting);
        }
      }
      if (!document.documentElement.hasAttribute('data-sc-substitute-frame')) {
        for (const [node, old] of leased) {
          if (old.anchor.parentNode) old.anchor.replaceWith(node);
          node.style.cssText = old.style;
        }
        leased.clear();
        return;
      }
      const indicators = document.querySelectorAll(
        '[data-testid="queue-inline-progress"],[data-testid="queue-notification-banner"],[data-testid="linear-progress-overall"]',
      );
      for (const indicator of indicators) {
        const node =
          indicator.getAttribute('data-testid') === 'linear-progress-overall'
            ? indicator.parentElement
            : indicator;
        if (!node || leased.has(node)) continue;
        const anchor = document.createComment('native progress portal');
        leased.set(node, { style: node.style.cssText, anchor });
        node.before(anchor);
        document.body.append(node);
        node.style.cssText +=
          ';position:fixed;top:40px;right:50px;width:220px;height:12px;display:block!important;visibility:visible!important;opacity:1!important';
      }
    }
    new MutationObserver(refresh).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-sc-substitute-frame'],
    });
    refresh();
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
