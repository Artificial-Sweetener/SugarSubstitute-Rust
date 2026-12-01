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
/**
 * Address files served by Comfy. Each consumer supplies its own file selection,
 * optional query fields and restrictions on which URLs it can accept.
 */
const rootView = '/view';
const apiView = '/api/view';

/** Resolve the native route against the requesting document or output origin. */
export function comfyFileViewUrl(base: string): URL {
  return new URL(rootView, base);
}

/** Preserve field order, literal filename encoding and the caller's native route form. */
export function comfyFileViewPath(
  fields: URLSearchParams | Record<string, string>,
  form: 'root' | 'api' = 'root',
): string {
  const query = fields instanceof URLSearchParams ? fields : new URLSearchParams(fields);
  return (form === 'api' ? apiView : rootView) + '?' + query.toString();
}

/** Match the exact path forms supported by this consumer. */
export function isComfyFileViewPath(path: string, accepted: 'root' | 'both'): boolean {
  return path === rootView || (accepted === 'both' && path === apiView);
}
