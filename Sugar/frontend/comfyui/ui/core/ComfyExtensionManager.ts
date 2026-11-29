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
/** Resolve Comfy's extension manager at the point where each host service needs it. */
import { isRecord, type UnknownRecord } from '../types/common.js';

/** A typed application may expose a manager before the other startup services exist. */
export function rawComfyExtensionManager(app: UnknownRecord | null | undefined): unknown {
  return app?.extensionManager;
}

/** Dynamic hosts supply the manager in one read, including an empty or malformed value. */
export function comfyExtensionManagerValue(app: unknown): unknown {
  return isRecord(app) ? rawComfyExtensionManager(app) : null;
}

/** Keep the validated lookup and subsequent read from the live application distinct. */
export function comfyExtensionManagerInApp<T>(
  app: UnknownRecord | null | undefined,
  unavailable: T,
): UnknownRecord | T {
  return isRecord(app?.extensionManager) ? app.extensionManager : unavailable;
}

/** Resolve an absent extension manager to an empty record. */
export function comfyExtensionManager(app: unknown): UnknownRecord;
/** Preserve the null sentinel used by callers that distinguish missing services. */
export function comfyExtensionManager(app: unknown, unavailable: null): UnknownRecord | null;
/** Resolve a dynamic application, using the caller's absent-manager behavior. */
export function comfyExtensionManager(
  app: unknown,
  unavailable: UnknownRecord | null = {},
): UnknownRecord | null {
  return isRecord(app) ? comfyExtensionManagerInApp(app, unavailable) : unavailable;
}
