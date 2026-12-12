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
/** Preserve bounded diagnostics across model-library requests. */
import { backendFailure } from '../core/BackendFailure.js';
/** Keep owned API failures accurate while bounding untrusted response text. */
export async function modelApiError(response, fallback) {
    try {
        const payload = await response.json();
        const { message } = backendFailure(payload);
        if (message && message.length <= 500)
            return new Error(message);
    }
    catch (failure) {
        console.warn('SugarCubes model API returned a non-JSON error response.', failure);
    }
    return new Error(fallback);
}
