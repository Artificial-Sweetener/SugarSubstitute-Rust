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
/** Prove a late marker request from a graph Comfy no longer presents leaves the current owners. */
import { expect, jest, test } from '@jest/globals';
import { CUBE_MARKER_KINDS } from '../../../frontend/comfyui/ui/graph/CubeMarkers.js';
import { LegacyMarkerWorkspace } from '../../../frontend/comfyui/ui/graph/LegacyMarkerWorkspace.js';

const MARKER_TYPE = Object.keys(CUBE_MARKER_KINDS)[0]!;

test('a late refresh from a graph Comfy no longer presents leaves the current graph owners alone', () => {
  const markerGraph = () => ({ _nodes: [{ type: MARKER_TYPE, widgets: [] }], _groups: [] });
  const previous = markerGraph();
  const current = markerGraph();
  let presented: object = current;
  const workspace = new LegacyMarkerWorkspace(
    {
      adapter: { getConsole: () => null },
      scheduler: { timeout: () => null },
      definitionStore: null,
    } as unknown as ConstructorParameters<typeof LegacyMarkerWorkspace>[0],
    () => presented as never,
  );
  const owners = workspace.forGraph(current as never);
  expect(owners?.graph).toBe(current);
  const dispose = jest.spyOn(owners!.dirty, 'dispose');
  expect(workspace.forGraph(previous as never)).toBeNull();
  expect(dispose).not.toHaveBeenCalled();
  expect(workspace.forGraph(current as never)).toBe(owners);
  // Once Comfy presents the other graph, the owners move with it.
  presented = previous;
  const next = workspace.forGraph(previous as never);
  expect(next?.graph).toBe(previous);
  expect(next).not.toBe(owners);
  expect(dispose).toHaveBeenCalledTimes(1);
  // A graph a caller names while Comfy presents none is served, as the public API promises.
  presented = null as never;
  expect(workspace.forGraph(current as never)?.graph).toBe(current);
  workspace.dispose();
});
