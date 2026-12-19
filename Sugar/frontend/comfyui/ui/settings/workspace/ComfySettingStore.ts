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
 * ComfyUI's setting store through its supported surface: values through
 * `app.extensionManager.setting` (`get`, `set`, `settings`) and changes through the
 * `<id>.change` events ComfyUI dispatches on `app.ui.settings` for every setting.
 */
import { comfyExtensionManagerValue } from '../../core/ComfyExtensionManager.js';
import { ComfySettingMethods, currentComfyUiSettings } from '../../core/ComfyUiSettings.js';
import { isRecord } from '../../types/common.js';
import type { SettingsValue } from './SettingsModel.js';

/** One registered setting's definition, as ComfyUI holds it. */
export interface ComfySettingDefinition {
  readonly id: string;
  readonly name?: string;
  readonly type?: unknown;
  readonly tooltip?: string;
  readonly category?: readonly string[];
  readonly sortOrder?: number;
  readonly options?: unknown;
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly deprecated?: boolean;
  readonly defaultValue?: unknown;
}

/** The store, or an explanation of what in ComfyUI changed. */
export class ComfySettingStore {
  constructor(private readonly app: unknown) {}

  /** Read one setting's current value. */
  get(id: string): unknown {
    return this.#api().get(id);
  }

  /** Write one setting through ComfyUI, which validates, persists and runs its handlers. */
  set(id: string, value: unknown): Promise<void> {
    return Promise.resolve(this.#api().set(id, value)).then(() => undefined);
  }

  /** Every registered setting, in registration order. */
  definitions(): ComfySettingDefinition[] {
    const settings = this.#api().settings;
    return Object.values(settings).filter(
      (value): value is ComfySettingDefinition => isRecord(value) && typeof value.id === 'string',
    );
  }

  /** Follow one setting's changes, whoever makes them, until the returned stop runs. */
  subscribe(id: string, listener: () => void): () => void {
    const target = this.#events();
    let following = true;
    // An older host announces a change before it commits the value; the listener reads the
    // setting, so it runs once the value it was told about is the one stored. A stop between
    // the announcement and that moment retires the listener with its subscription.
    const handler = (event: Event): void => {
      const detail: unknown = event instanceof CustomEvent ? event.detail : null;
      const announced = isRecord(detail) && 'value' in detail;
      if (announced && !Object.is(detail.value, this.#api().get(id)))
        queueMicrotask(() => {
          if (following) listener();
        });
      else listener();
    };
    target.addEventListener(`${id}.change`, handler);
    return () => {
      following = false;
      target.removeEventListener(`${id}.change`, handler);
    };
  }

  /**
   * Register a setting. SugarCubes' settings belong to feature instances created after ComfyUI
   * registers the extension, so they register through `app.ui.settings.addSetting` rather than
   * the extension's static `settings` list. Values the workspace draws register as `hidden`:
   * ComfyUI keeps them, persists them and runs their handlers, and never draws them.
   */
  register(definition: Readonly<Record<string, unknown>> & { readonly id: string }): void {
    const settings = currentComfyUiSettings(this.app);
    const methods = isRecord(settings) ? new ComfySettingMethods(settings) : null;
    if (!methods?.register)
      throw new Error('ComfyUI settings changed: settings registration is unavailable.');
    methods.register(definition);
  }

  /** A live value bound to one setting. */
  value<T>(id: string, decode: (value: unknown) => T): SettingsValue<T> {
    return {
      read: () => decode(this.get(id)),
      write: (value) => this.set(id, value),
      subscribe: (listener) => this.subscribe(id, listener),
    };
  }

  #api(): {
    get(id: string): unknown;
    set(id: string, value: unknown): unknown;
    settings: Record<string, unknown>;
  } {
    const manager = comfyExtensionManagerValue(this.app);
    const setting = isRecord(manager) ? manager.setting : null;
    if (
      !isRecord(setting) ||
      typeof setting.get !== 'function' ||
      typeof setting.set !== 'function' ||
      !isRecord(setting.settings)
    )
      throw new Error('ComfyUI settings changed: extensionManager.setting is unavailable.');
    const api = setting;
    const get = setting.get;
    const set = setting.set;
    const settings = setting.settings;
    return {
      get: (id) => get.call(api, id),
      set: (id, value) => set.call(api, id, value),
      settings,
    };
  }

  #events(): EventTarget {
    const settings = currentComfyUiSettings(this.app);
    if (!(settings instanceof EventTarget))
      throw new Error('ComfyUI settings changed: setting change events are unavailable.');
    return settings;
  }
}

/** A boolean read leniently from a stored value. */
export const asBoolean = (value: unknown): boolean => value === true;
/** A string read from a stored value, or empty. */
export const asString = (value: unknown): string => (typeof value === 'string' ? value : '');
/** A finite number read from a stored value, or zero. */
export const asNumber = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;
