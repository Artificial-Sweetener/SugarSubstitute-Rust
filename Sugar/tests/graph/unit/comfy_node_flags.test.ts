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
/** Pin the historical flag representations, native access order and restoration protocol. */
import { expect, test } from '@jest/globals';
import {
  applyAuthoredComfyNodeFlags,
  authoredComfyNodeFlags,
  checkedComfyNodeCollapsed,
  comfyNodeCollapsed,
  expandComfyFaceFlags,
  rememberComfyFaceFlags,
  withExpandedComfyWidgetFlags,
} from '../../../frontend/comfyui/ui/graph/ComfyNodeFlags.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

test('checked geometry rereads native flags while the typed widget predicate reads once', () => {
  let reads = 0;
  const node = {
    get flags() {
      return { collapsed: ++reads === 2 };
    },
  };
  expect(checkedComfyNodeCollapsed(node)).toBe(true);
  expect(reads).toBe(2);
  reads = 0;
  expect(comfyNodeCollapsed(node)).toBe(false);
  expect(reads).toBe(1);
  const callable = Object.assign(() => {}, { collapsed: true });
  const foreign = { flags: callable } as unknown as ComfyNode;
  expect(checkedComfyNodeCollapsed(foreign)).toBe(false);
  expect(comfyNodeCollapsed(foreign)).toBe(true);
});

test('authored flags prefer the top-level record, use the historical extra field and copy without sharing', () => {
  const current = { collapsed: false, custom: 'kept' },
    historical = { collapsed: true };
  const node: ComfyNode = { flags: { untouched: true } };
  expect(authoredComfyNodeFlags({ flags: current, extra: { flags: historical } })).toBe(current);
  expect(authoredComfyNodeFlags({ flags: false, extra: { flags: historical } })).toBe(historical);
  applyAuthoredComfyNodeFlags(node, { flags: current });
  expect(node.flags).toEqual(current);
  expect(node.flags).not.toBe(current);
  const existing = node.flags;
  applyAuthoredComfyNodeFlags(node, { flags: 3, extra: { flags: null } });
  expect(node.flags).toBe(existing);
});

test('the temporary face restores inherited setters while the widget probe only removes its inherited override', () => {
  const flags = { collapsed: true, other: 42 };
  const writes: unknown[] = [];
  const inherited = Object.defineProperty({}, 'flags', {
    get: () => flags,
    set: (value) => writes.push(value),
  });
  const node = Object.create(inherited) as ComfyNode;
  const restore = rememberComfyFaceFlags(node);
  expandComfyFaceFlags(node);
  restore();
  expect(writes).toEqual([{ collapsed: false, other: 42 }, flags]);
  expect(writes[1]).toBe(flags);
  writes.length = 0;
  expect(() =>
    withExpandedComfyWidgetFlags(node, () => {
      throw new Error('native widget failed');
    }),
  ).toThrow('native widget failed');
  expect(writes).toEqual([{ collapsed: false, other: 42 }]);
  expect(Object.hasOwn(node, 'flags')).toBe(false);
});
