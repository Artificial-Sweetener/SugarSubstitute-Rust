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

/** Exercise job-qualified progress, exact history payloads, and host listener re-registration. */
window.addEventListener(
  'sugar-compatibility-arm',
  async () => {
    const { api } = await import('/scripts/api.js');
    const fetchApi = api.fetchApi;
    api.fetchApi = async function (path, options, ...args) {
      const response = await fetchApi.call(this, path, options, ...args);
      if (
        typeof path !== 'string' ||
        !path.startsWith('/history/') ||
        !options?.signal ||
        !response.ok
      )
        return response;
      const records = await response.json();
      for (const entry of Object.values(records)) entry.outputs = {};
      return Response.json(records);
    };
    const dispatch = api.dispatchCustomEvent;
    api.dispatchCustomEvent = function (type, data, ...rest) {
      if (type === 'progress' || type === 'progress_state') {
        const detail = { ...data, prompt_id: 'unrelated-native-retry' };
        if (detail.nodes)
          detail.nodes = Object.fromEntries(
            Object.entries(detail.nodes).map(([key, node]) => [
              key,
              { ...node, prompt_id: detail.prompt_id },
            ]),
          );
        return dispatch.call(this, type, detail, ...rest);
      }
      return dispatch.call(this, type, data, ...rest);
    };
    const removed = new Set(),
      add = api.addEventListener,
      remove = api.removeEventListener;
    api.removeEventListener = function (name, listener, ...args) {
      if (name === 'execution_start' || name === 'execution_success') removed.add(name);
      return remove.call(this, name, listener, ...args);
    };
    api.addEventListener = function (name, listener, ...args) {
      if (removed.delete(name))
        add.call(this, name, (event) => listener.call(this, event), ...args);
      return add.call(this, name, listener, ...args);
    };
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
