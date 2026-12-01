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

/** Exercise a changed native menu renderer and stale/missing workflow data at Comfy's transport boundary. */
window.addEventListener(
  'sugar-compatibility-arm',
  async () => {
    const { api } = await import('/scripts/api.js');
    const app = window.app;
    new MutationObserver(() => {
      if (
        !app.graph?._nodes?.some((n) =>
          n.properties?.sugarcubes_cube?.cube_id?.endsWith('/ReadOnlyMenu.cube'),
        )
      )
        return;
      for (const item of document.querySelectorAll('.litemenu-entry,[role=menuitem]')) {
        if (item.textContent === 'Capture Cube') item.textContent = 'Save Cube';
      }
    }).observe(document.body, { childList: true, subtree: true });
    const fetchApi = api.fetchApi;
    let classifiedStale;
    api.fetchApi = function (path, options, ...rest) {
      if (typeof options?.body !== 'string' || !String(path).includes('/cubes/'))
        return fetchApi.call(this, path, options, ...rest);
      const body = JSON.parse(options.body);
      if (
        String(path).endsWith('/classify-workflow') &&
        body.workflow?.definitions?.subgraphs?.some((d) =>
          d.extra?.sugarcubes_document?.cube_id?.includes('/StaleFixture/'),
        )
      )
        classifiedStale = body.workflow;
      if (String(path).endsWith('/sync-source') && classifiedStale) body.workflow = classifiedStale;
      else if (
        ['/captured', '/forks', '/sync-source'].some((route) => String(path).endsWith(route)) &&
        body.workflow
      ) {
        // The host drops declared subgraphs while forwarding a saved workflow.
        body.workflow.definitions = { subgraphs: [] };
      }
      return fetchApi.call(this, path, { ...options, body: JSON.stringify(body) }, ...rest);
    };
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
