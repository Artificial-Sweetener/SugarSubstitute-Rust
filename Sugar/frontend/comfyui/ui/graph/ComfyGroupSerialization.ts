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
/** Own the native group metadata hooks for the lifetime of the installed UI. */
import type { ComfyGroup } from '../types/graph.js';
import { isRecord, type UnknownRecord } from '../types/common.js';
import {
  getGroupSugarcubes,
  setGroupSugarcubes,
  type CubeGroupMetadataRecord,
} from './GroupMetadata.js';

interface GroupPrototype extends ComfyGroup {
  serialize?(...args: unknown[]): UnknownRecord;
  configure?(info: UnknownRecord, ...args: unknown[]): unknown;
}

interface GroupConstructor {
  prototype: GroupPrototype;
}

interface GroupSerializationAdapter {
  getLiteGraph?(): { LGraphGroup?: GroupConstructor } | null;
}

interface Binding {
  owners: number;
  release(): void;
}
const bindings = new WeakMap<GroupPrototype, Binding>();

/** Share a single pair of callbacks until the final UI releases this native prototype. */
export function ensureGroupSerialization(
  adapter: GroupSerializationAdapter | null | undefined,
): () => void {
  const prototype = adapter?.getLiteGraph?.()?.LGraphGroup?.prototype;
  if (!prototype) return () => {};
  const install = (): Binding => {
    const serialize = prototype.serialize;
    const configure = prototype.configure;
    const ownSerialize = Object.hasOwn(prototype, 'serialize');
    const ownConfigure = Object.hasOwn(prototype, 'configure');
    const wrappedSerialize = function (this: GroupPrototype, ...args: unknown[]): UnknownRecord {
      const payload =
        typeof serialize === 'function' ? serialize.apply(this, args) : { id: this.id };
      if (bindings.get(prototype) === binding) {
        const metadata = getGroupSugarcubes(this);
        if (metadata) payload.sugarcubes = metadata;
      }
      return payload;
    };
    const wrappedConfigure = function (
      this: GroupPrototype,
      info: UnknownRecord,
      ...args: unknown[]
    ): unknown {
      const result =
        typeof configure === 'function' ? configure.call(this, info, ...args) : undefined;
      if (bindings.get(prototype) === binding && isRecord(info.sugarcubes)) {
        setGroupSugarcubes(this, info.sugarcubes as CubeGroupMetadataRecord);
      }
      return result;
    };
    const binding: Binding = {
      owners: 0,
      release() {
        bindings.delete(prototype);
        if (prototype.configure === wrappedConfigure) {
          if (ownConfigure) Reflect.set(prototype, 'configure', configure);
          else delete prototype.configure;
        }
        if (prototype.serialize === wrappedSerialize) {
          if (ownSerialize) Reflect.set(prototype, 'serialize', serialize);
          else delete prototype.serialize;
        }
      },
    };
    try {
      prototype.serialize = wrappedSerialize;
      prototype.configure = wrappedConfigure;
    } catch (error) {
      binding.release();
      throw error;
    }
    bindings.set(prototype, binding);
    return binding;
  };

  const binding = bindings.get(prototype) ?? install();
  binding.owners++;
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    if (--binding.owners === 0) binding.release();
  };
}
