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
/** Locate the settings registry exposed through Comfy's UI object. */
import { isRecord, type UnknownRecord } from '../types/common.js';

interface ComfyUi extends UnknownRecord {
  settings?: unknown;
}

/** Read one already validated UI object's current settings, including event targets. */
export function rawComfyUiSettings(ui: ComfyUi): unknown {
  return ui.settings;
}

/** Re-read the native property after validation so a replaced live registry supplies the methods. */
export function comfySettingsInUi(
  ui: ComfyUi,
  unavailable: UnknownRecord | null,
): UnknownRecord | null {
  return isRecord(ui.settings) ? ui.settings : unavailable;
}

/** Resolve the settings registry with the caller's fallback for an unavailable settings record. */
export function comfySettingsRecord(app: unknown): UnknownRecord;
/** Let callers distinguish an unavailable registry from a present empty one. */
export function comfySettingsRecord(app: unknown, unavailable: null): UnknownRecord | null;
/** Validate the current app, UI and settings at the point of use. */
export function comfySettingsRecord(
  app: unknown,
  unavailable: UnknownRecord | null = {},
): UnknownRecord | null {
  const host = isRecord(app) ? app : {};
  const ui = isRecord(host.ui) ? host.ui : {};
  return comfySettingsInUi(ui, unavailable);
}

/** Inspect the current UI and settings once each when binding registration or an event target. */
export function currentComfyUiSettings(app: unknown): unknown {
  const ui = isRecord(app) ? app.ui : null;
  return isRecord(ui) ? rawComfyUiSettings(ui) : null;
}

/** Return the live palette value table after validating the native store's current value. */
export function comfySettingsValues(app: unknown): UnknownRecord | null {
  const registry = comfySettingsRecord(app);
  return isRecord(registry.settingsValues) ? registry.settingsValues : null;
}

/** The callable operations on Comfy's UI registry, bound to the registry that supplied them. */
export class ComfySettingMethods {
  constructor(private readonly registry: UnknownRecord) {}

  /** Read a setting with the host's native distinction between omitted and explicit defaults. */
  get read(): ((id: string, fallback?: unknown) => unknown) | undefined {
    return this.#bind(this.registry.getSettingValue);
  }

  /** Change a persisted value through the writer exposed at lookup time. */
  get write(): ((id: string, value: unknown) => unknown) | undefined {
    return this.#bind(this.registry.setSettingValue);
  }

  /** Register a definition and preserve Comfy's synchronous onChange behavior. */
  get register(): ((definition: UnknownRecord) => unknown) | undefined {
    return this.#bind(this.registry.addSetting);
  }

  #bind<Args extends unknown[]>(method: unknown): ((...args: Args) => unknown) | undefined {
    if (typeof method !== 'function') return undefined;
    return (...args) => method.call(this.registry, ...args);
  }
}
