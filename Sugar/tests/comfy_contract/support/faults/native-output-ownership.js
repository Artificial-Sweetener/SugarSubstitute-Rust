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

/** The host renames the prefix field label, posted mask reference and run-image source property. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const liveFetch = window.fetch;
    window.fetch = async function (resource, init) {
      const path = new URL(resource instanceof Request ? resource.url : resource, location.href)
        .pathname;
      if (path.endsWith('/upload/mask') && init?.body instanceof FormData) {
        const fields = init.body;
        if (fields.has('original_ref')) {
          fields.set('source_ref', fields.get('original_ref'));
          fields.delete('original_ref');
        }
      }
      const response = await liveFetch.call(this, resource, init);
      if (path.endsWith('/sugarcubes/output-saving/run-images') && response.ok) {
        const body = await response.json();
        for (const image of body.images ?? []) {
          image.node_id = image.source_node_id;
          delete image.source_node_id;
        }
        return Response.json(body, { status: response.status });
      }
      return response;
    };
    function change() {
      for (const input of document.querySelectorAll('.lg-node [aria-label="filename_prefix"]'))
        input.setAttribute('aria-label', 'Output filename prefix');
    }
    new MutationObserver(change).observe(document.body, { childList: true, subtree: true });
    change();
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
