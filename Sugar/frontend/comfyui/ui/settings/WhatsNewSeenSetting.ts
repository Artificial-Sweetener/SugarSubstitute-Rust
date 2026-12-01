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
/** Keep the versions the user has been shown What's new for in Comfy's persisted settings. */
import { ComfySettingMethods, comfySettingsRecord } from '../core/ComfyUiSettings.js';
import { isRecord } from '../types/common.js';
import type { SeenReleaseStore } from '../core/release_notes/WhatsNewPresenter.js';

/** The hidden setting holding `{ [product]: version }`. */
export const WHATS_NEW_SEEN_SETTING_ID = 'SugarCubes.WhatsNew.SeenVersions';
const TOKEN = /^[a-z0-9.-]{1,64}$/;

/** Read and record seen versions through Comfy's settings store. */
export class WhatsNewSeenSetting implements SeenReleaseStore {
  readonly #methods: ComfySettingMethods;
  #values: Record<string, string>;

  /** Register the hidden setting once; it never appears in the settings dialog. */
  constructor(app: unknown) {
    const settings = comfySettingsRecord(app, null);
    const methods = settings ? new ComfySettingMethods(settings) : null;
    if (!methods || !methods.register || !methods.write)
      throw new Error("Comfy settings are unavailable for What's new.");
    this.#methods = methods;
    methods.register({
      id: WHATS_NEW_SEEN_SETTING_ID,
      name: "What's new: versions already shown",
      type: 'hidden',
      defaultValue: {},
    });
    this.#values = this.#stored();
  }

  read(product: string): string | null {
    return this.#values[product] ?? null;
  }

  record(product: string, version: string): void {
    if (!TOKEN.test(version)) return;
    this.#values = { ...this.#stored(), [product]: version };
    const write = this.#methods.write;
    if (!write) throw new TypeError('Comfy settings.setSettingValue is no longer callable.');
    write(WHATS_NEW_SEEN_SETTING_ID, this.#values);
  }

  /** The stored map with anything that is not a product's version dropped. */
  #stored(): Record<string, string> {
    const get = this.#methods.read;
    const value: unknown = get ? get(WHATS_NEW_SEEN_SETTING_ID) : undefined;
    const values: Record<string, string> = {};
    if (!isRecord(value)) return values;
    for (const [product, version] of Object.entries(value))
      if (typeof version === 'string' && TOKEN.test(version)) values[product] = version;
    return values;
  }
}
