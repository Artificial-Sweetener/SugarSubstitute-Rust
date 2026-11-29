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
/** Characterize the different ways existing SugarCubes features ask Comfy to identify a subgraph. */
import { expect, jest, test } from '@jest/globals';
import {
  isCubeNode,
  isCubePlacementCandidate,
} from '../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';
import { initializePromotedWidgetIdentity } from '../../../frontend/comfyui/ui/cube/node/PromotedWidgetIdentityInitializer.js';
import { projectNativeWidgetOrigins } from '../../../frontend/comfyui/ui/surface/NativeWidgetOrigins.js';

test('placement captures the subgraph predicate once while a configured Cube rechecks the live method', () => {
  let reads = 0;
  const changed = new Error('host replaced its predicate');
  const node = {
    properties: { sugarcubes_kind: 'cube' },
    get isSubgraphNode() {
      if (++reads > 1) throw changed;
      return function (this: unknown) {
        expect(this).toBe(node);
        return true;
      };
    },
  };
  expect(isCubePlacementCandidate(node)).toBe(true);
  expect(reads).toBe(1);
  reads = 0;
  expect(() => isCubeNode(node)).toThrow(changed);
  expect(reads).toBe(2);
});

test('widget projection validates then invokes the current native method directly on its node', () => {
  const values = [{ name: 'width' }];
  const captured = jest.fn(() => true);
  let reads = 0;
  const second = function (this: unknown) {
    expect(this).toBe(node);
    return false;
  };
  Object.defineProperty(second, 'call', {
    value: () => {
      throw new Error('projection calls the method directly');
    },
  });
  const node = {
    get isSubgraphNode() {
      return ++reads === 1 ? captured : second;
    },
  };
  const result = projectNativeWidgetOrigins(node, values);
  expect(result).toEqual(values);
  expect(result).not.toBe(values);
  expect(reads).toBe(2);
  expect(captured).not.toHaveBeenCalled();
});

test('promoted widget identity requires the literal true result and preserves an invalid native predicate error', () => {
  const configure = jest.fn();
  const node = { configure };
  initializePromotedWidgetIdentity(node);
  Object.defineProperty(node, 'isSubgraphNode', { value: () => 1, configurable: true });
  initializePromotedWidgetIdentity(node);
  expect(configure).not.toHaveBeenCalled();
  Object.defineProperty(node, 'isSubgraphNode', { value: 3, configurable: true });
  expect(() => initializePromotedWidgetIdentity(node)).toThrow(TypeError);
  Object.defineProperty(node, 'isSubgraphNode', { value: () => true });
  initializePromotedWidgetIdentity(node);
  expect(configure).toHaveBeenCalledWith({});
});
