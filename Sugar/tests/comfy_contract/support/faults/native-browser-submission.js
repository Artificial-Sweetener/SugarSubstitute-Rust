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

/** Make one isolated Comfy installation bind assigned transports, accept rejections, and lose outgoing payload fields. */
window.addEventListener(
  'sugar-compatibility-arm',
  async () => {
    const { api } = await import('/scripts/api.js');
    const nativeQueue = api.queuePrompt.bind(api);
    api.queuePrompt = async (...args) => {
      try {
        return await nativeQueue(...args);
      } catch {
        return { prompt_id: 'native-error-was-accepted' };
      }
    };
    const original = api.fetchApi.bind(api);
    let current = function (path, options) {
      if (path.endsWith('/sugarcubes/v2/executions/queue') && typeof options?.body === 'string') {
        const body = JSON.parse(options.body);
        if (body.extra_data) delete body.extra_data.auth_token_comfy_org;
        let serialized = JSON.stringify(body);
        if (serialized.includes('a castle'))
          serialized = serialized.replaceAll('stars', 'wrong scene');
        options = { ...options, body: serialized };
      }
      return original(path, options);
    };
    Object.defineProperty(api, 'fetchApi', {
      configurable: true,
      get: () => current,
      set: (value) => {
        current = value.bind(api);
      },
    });
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
