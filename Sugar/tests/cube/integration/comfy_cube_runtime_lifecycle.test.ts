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
/** Characterize graph-bound Cube runtime ownership across workflow loads. */

import { jest } from '@jest/globals';
import { ComfyCubeRuntimeLifecycle } from '../../../frontend/comfyui/ui/cube/ComfyCubeRuntimeLifecycle.js';
import type { ComfyCubeRuntime } from '../../../frontend/comfyui/ui/cube/ComfyCubeRuntimeContract.js';
import { CubeInstanceActions } from '../../../frontend/comfyui/ui/cube/stack/CubeInstanceActions.js';
import { CubeNodeCatalog } from '../../../frontend/comfyui/ui/cube/node/CubeNodeCatalog.js';
import { CubeEditorContextResolver } from '../../../frontend/comfyui/ui/surface/CubeEditorContextResolver.js';
import { CubeChainService } from '../../../frontend/comfyui/ui/cube/chain/CubeChainService.js';

/** Build the smallest graph-bound runtime needed by the lifecycle owner. */
function createRuntime(dispose: () => void, rootGraph: object = {}): ComfyCubeRuntime {
  const nodes = new CubeNodeCatalog();
  const chain = new CubeChainService({
    graph: { _nodes: [] },
    nodes,
    isCurrentRoot: () => false,
    matches: () => [],
    accepts: () => true,
    commit: { commit: () => [] },
  });
  return {
    rootGraph,
    construction: {} as ComfyCubeRuntime['construction'],
    placement: {} as ComfyCubeRuntime['placement'],
    authoring: {} as ComfyCubeRuntime['authoring'],
    nodes,
    chain,
    instanceActions: new CubeInstanceActions({
      nodes,
      graph: {
        add() {},
        remove() {},
        assertReversibleTopology() {},
        releaseDefinitions() {},
        getNodeById: () => null,
        getLink: () => null,
      },
      history: { beforeChange() {}, afterChange() {}, setDirtyCanvas() {} },
      createId: () => 'unused',
      scope: {
        assertCurrentRoot() {
          throw new Error('Inactive lifecycle fixture');
        },
      },
      chain,
    }),
    cardState: {} as ComfyCubeRuntime['cardState'],
    graphChanges: { subscribe: () => () => undefined },
    versionAvailability: {} as ComfyCubeRuntime['versionAvailability'],
    versionSwitch: {} as ComfyCubeRuntime['versionSwitch'],
    graphScope: {} as ComfyCubeRuntime['graphScope'],
    graphInventory: {} as ComfyCubeRuntime['graphInventory'],
    hostPlacementGuard: {} as ComfyCubeRuntime['hostPlacementGuard'],
    contexts: new CubeEditorContextResolver(nodes),
    metadataHud: null,
    proximityEndpoints: { discover: () => ({ outputs: [], inputs: [] }) },
    proximityPresentation: { updateMatches: () => undefined },
    getNativeRenderer: async () => ({
      mount: () => ({ refresh() {}, unmount() {} }),
      dispose() {},
    }),
    definitions: {
      add: (payload) => ({ payload, definitionIds: [], warnings: [] }),
      discard: () => undefined,
    },
    restoreLegacy: () => ({ migrated: 0, connected: 0, warnings: [] }),
    detectLegacyBlueprints: () => 0,
    dispose,
  };
}

describe('ComfyCubeRuntimeLifecycle', () => {
  test('creates lazily and disposes before the next graph configuration', () => {
    const firstDispose = jest.fn();
    const secondDispose = jest.fn();
    const create = jest
      .fn<() => ComfyCubeRuntime>()
      .mockReturnValueOnce(createRuntime(firstDispose))
      .mockReturnValueOnce(createRuntime(secondDispose));
    const lifecycle = new ComfyCubeRuntimeLifecycle(create);

    expect(lifecycle.current()).toBeNull();
    expect(lifecycle.require()).toBe(lifecycle.require());
    expect(lifecycle.current()).not.toBeNull();
    expect(create).toHaveBeenCalledTimes(1);

    lifecycle.reset();
    expect(firstDispose).toHaveBeenCalledTimes(1);
    expect(lifecycle.current()).toBeNull();
    expect(lifecycle.require()).not.toBeNull();
    expect(create).toHaveBeenCalledTimes(2);

    lifecycle.reset();
    expect(secondDispose).toHaveBeenCalledTimes(1);
  });

  test('recognizes a runtime built for a root graph Comfy no longer presents', () => {
    const first = {};
    const lifecycle = new ComfyCubeRuntimeLifecycle(() => createRuntime(() => undefined, first));

    // Before any runtime exists there is nothing bound to a former graph.
    expect(lifecycle.boundElsewhere({})).toBe(false);
    lifecycle.require();
    expect(lifecycle.boundElsewhere(first)).toBe(false);
    // Comfy presented another workflow's retained root graph without configuring it.
    expect(lifecycle.boundElsewhere({})).toBe(true);
  });
});
