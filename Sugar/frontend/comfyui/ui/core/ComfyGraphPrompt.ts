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
/** Request a prompt and its matching workflow from the current native application. */
import type { ComfyApplication } from '../types/graph.js';
import { isRecord } from '../types/common.js';

/** Retain the optional host API result, including synchronous payloads and native rejections. */
export function optionalComfyGraphPrompt(app: ComfyApplication | null | undefined): unknown {
  return app?.graphToPrompt?.();
}

/** Use the current method once on its application receiver when compilation is mandatory. */
export function requireComfyGraphPrompt(app: unknown, message: string): unknown {
  const read = isRecord(app) ? app.graphToPrompt : null;
  if (typeof read !== 'function') throw new Error(message);
  return Reflect.apply(read, app, []);
}
