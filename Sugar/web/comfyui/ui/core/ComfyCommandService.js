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
/** Access the live command service exposed by Comfy's extension manager. */
import { isRecord } from '../types/common.js';
/** Read once for operations that validate the acquired command object. */
export function rawComfyCommandService(manager) {
    return manager.command;
}
/** Retain the live second lookup and the consumer's unavailable-service fallback. */
export function comfyCommandServiceOr(manager, unavailable) {
    return manager && isRecord(manager.command) ? manager.command : unavailable;
}
/** Test the current dispatcher while leaving the next read live. */
export function hasComfyCommandExecutor(service) {
    return typeof service.execute === 'function';
}
/** Preserve the host getter and its receiver. */
export function rawComfyCommandExecutor(service) {
    return service.execute;
}
