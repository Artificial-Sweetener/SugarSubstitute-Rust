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
/** Draw random identities on every origin ComfyUI is served from. */
/**
 * Draw a version 4 UUID in the lowercase form ComfyUI gives its own job ids.
 *
 * `crypto.randomUUID` exists only on secure origins, and ComfyUI is often reached over plain HTTP
 * on a local network, where `crypto.getRandomValues` is still available.
 */
export function randomUuid() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes.set([((bytes.at(6) ?? 0) & 0x0f) | 0x40], 6);
    bytes.set([((bytes.at(8) ?? 0) & 0x3f) | 0x80], 8);
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return [
        hex.slice(0, 8),
        hex.slice(8, 12),
        hex.slice(12, 16),
        hex.slice(16, 20),
        hex.slice(20),
    ].join('-');
}
