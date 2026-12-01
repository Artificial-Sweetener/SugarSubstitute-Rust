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

/** Change identifier encoding, reconnect history and integer decoding in the installed Comfy client. */
window.addEventListener(
  'sugar-compatibility-arm',
  async () => {
    const { api } = await import('/scripts/api.js');
    const send = api.fetchApi;
    let reconnected = false;
    api.addEventListener('reconnected', () => {
      reconnected = true;
    });
    api.fetchApi = async function (path, ...rest) {
      if (typeof path !== 'string') return send.call(this, path, ...rest);
      if (path.startsWith('/jobs/compatibility%20route')) path = path.replace('%2F', '%252F');
      const response = await send.call(this, path, ...rest);
      if (reconnected && path.startsWith('/jobs?status=completed') && response.ok) {
        const previous = await response.json();
        return Response.json({ ...previous, jobs: [] });
      }
      if (path.startsWith('/history/') && response.ok) {
        const raw = await response.clone().text();
        if (raw.includes('compatNoise') && raw.includes('18446744073709551615'))
          return Response.json(JSON.parse(raw));
      }
      return response;
    };
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
