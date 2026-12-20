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
/** Preserve the receiver and the point at which each workflow request obtains its serializer. */
import { jest } from '@jest/globals';
import {
  optionalComfyGraphSnapshot,
  requireComfyGraphSerializer,
} from '../../../frontend/comfyui/ui/graph/ComfyGraphSerialization.js';

test('direct requests capture a serializer while relation projection reads the current method', () => {
  const saved = { nodes: [] };
  const initial = jest.fn(() => saved);
  const replacement = jest.fn(() => ({ nodes: [1] }));
  const graph: { serialize: () => unknown } = { serialize: initial };
  const direct = requireComfyGraphSerializer(graph);
  expect(initial).not.toHaveBeenCalled();
  graph.serialize = replacement;
  expect(direct()).toBe(saved);
  expect(initial.mock.contexts[0]).toBe(graph);
  expect(optionalComfyGraphSnapshot(graph)).toEqual({ nodes: [1] });
  expect(replacement.mock.contexts[0]).toBe(graph);
});

test('an unavailable optional graph and a required queue serializer have distinct failure paths', () => {
  expect(optionalComfyGraphSnapshot(undefined)).toBeUndefined();
  expect(optionalComfyGraphSnapshot({})).toBeUndefined();
  expect(() => requireComfyGraphSerializer({})).toThrow(/cannot be serialized/);
  const error = new Error('host fault');
  const graph = {
    serialize() {
      throw error;
    },
  };
  expect(requireComfyGraphSerializer(graph)).toThrow(error);
  expect(() => optionalComfyGraphSnapshot(graph)).toThrow(error);
});
