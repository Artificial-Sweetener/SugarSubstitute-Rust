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
import { ensureGroupSerialization } from '../../../frontend/comfyui/ui/graph/ComfyGroupSerialization.js';
import {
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

test.each(['before', 'after'])(
  'preserves a peer installed %s group metadata through teardown',
  async (order) => {
    const host = {
      serialize(this: object, ...args: unknown[]) {
        return { args, receiver: this };
      },
      configure(this: object, ...args: unknown[]) {
        return args[1];
      },
    };
    const original = { ...host };
    const peer = () => {
      const inner = { ...host };
      host.serialize = function (...args) {
        return inner.serialize.apply(this, args);
      };
      host.configure = function (...args) {
        return inner.configure.apply(this, args);
      };
      return { ...host };
    };
    const adapter = { getLiteGraph: () => ({ LGraphGroup: { prototype: host } }) };
    const before = order === 'before' ? peer() : null;
    const release = ensureGroupSerialization(adapter);
    const neighbor = before ?? peer();
    const group = Object.create(host) as typeof host;
    const metadata = { instance_id: 'first' };
    const info = { sugarcubes: metadata };
    const extra = {};
    expect(group.configure(info, extra)).toBe(extra);
    expect(getGroupSugarcubes(group)).toBe(metadata);
    expect(group.serialize(extra, info)).toMatchObject({
      args: [extra, info],
      sugarcubes: metadata,
    });
    expect(group.serialize().receiver).toBe(group);
    const failure = Error('native configure rejected');
    const rejection = Promise.reject(failure);
    const caught = expect(rejection).rejects.toBe(failure);
    expect(group.configure({}, rejection)).toBe(rejection);
    await caught;
    release();
    expect(host).toEqual(neighbor);
    expect(group.serialize()).not.toHaveProperty('sugarcubes');
    group.configure({ sugarcubes: { instance_id: 'stale' } });
    expect(getGroupSugarcubes(group)).toBe(metadata);
    const again = ensureGroupSerialization(adapter);
    expect(group.serialize()).toHaveProperty('sugarcubes', metadata);
    release();
    expect(group.serialize()).toHaveProperty('sugarcubes', metadata);
    again();
    expect(host).toEqual(neighbor);
    Object.assign(host, original);
  },
);

test('a rejected second hook removes the first override and retains inherited behavior', () => {
  const parent = { serialize: () => ({ title: 'Native' }) };
  const prototype = Object.create(parent) as Group;
  const configure = () => {};
  Object.defineProperty(prototype, 'configure', { value: configure, writable: false });
  expect(() => install(prototype)).toThrow(TypeError);
  expect(prototype.configure).toBe(configure);
  expect(Object.hasOwn(prototype, 'serialize')).toBe(false);
  expect(prototype.serialize).toBe(parent.serialize);
});
