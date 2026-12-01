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
/** Preserve the native receivers, payload and older fallbacks of the managed group metadata hooks. */
import { expect, test } from '@jest/globals';
import {
  ensureGroupSerialization,
  getGroupSugarcubes,
  setGroupSugarcubes,
} from '../../../frontend/comfyui/ui/graph/GroupMetadata.js';
import type { ComfyGroup } from '../../../frontend/comfyui/ui/types/graph.js';

interface Group extends ComfyGroup {
  serialize?(): Record<string, unknown>;
  configure?(payload: Record<string, unknown>): void;
}

function install(prototype: Group): void {
  ensureGroupSerialization({ getLiteGraph: () => ({ LGraphGroup: { prototype } }) });
}

test('native group serialization preserves the returned payload identity and configuration receives the original receiver and input', () => {
  const native: Record<string, unknown> = { title: 'Paint study', nativeField: 17 };
  const calls: unknown[] = [];
  const prototype: Group = {
    serialize() {
      calls.push(this);
      return native;
    },
    configure(data) {
      calls.push(this, data, getGroupSugarcubes(this));
    },
  };
  install(prototype);
  const hook = prototype.serialize;
  install(prototype);
  expect(prototype.serialize).toBe(hook);
  const painted = Object.create(prototype) as Group;
  const metadata = { instance_id: 'study-1', managed: true };
  setGroupSugarcubes(painted, metadata);
  expect(painted.serialize!()).toBe(native);
  expect(native.sugarcubes).toBe(metadata);
  const reopened = Object.create(prototype) as Group;
  reopened.configure!(native);
  expect(calls).toEqual([painted, reopened, native, null]);
  expect(getGroupSugarcubes(reopened)).toBe(metadata);
  expect(native.nativeField).toBe(17);
});

test('groups without native hooks retain ID and metadata, and a native configure exception stops metadata replacement', () => {
  const empty: Group = {};
  install(empty);
  const group = Object.assign(Object.create(empty) as Group, { id: 7 });
  expect(group.serialize!()).toEqual({ id: 7 });
  group.configure!({ sugarcubes: 'invalid' });
  expect(getGroupSugarcubes(group)).toBeNull();
  group.configure!({ sugarcubes: { instance_id: 'legacy' } });
  expect(group.serialize!()).toEqual({ id: 7, sugarcubes: { instance_id: 'legacy' } });
  const error = new Error('native configure interrupted');
  const rejecting: Group = {
    configure() {
      throw error;
    },
  };
  install(rejecting);
  expect(() => rejecting.configure!({ sugarcubes: { instance_id: 'unapplied' } })).toThrow(error);
  expect(getGroupSugarcubes(rejecting)).toBeNull();
});
