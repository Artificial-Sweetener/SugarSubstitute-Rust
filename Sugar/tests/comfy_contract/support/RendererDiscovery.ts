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
/** Replay a failed native renderer lookup and record the specific installed sources it inspected. */
import type { Page } from '@playwright/test';

/** Observe the production traversal and source transformations without executing any rewritten chunk. */
export async function traceRendererDiscovery(page: Page) {
  return page.evaluate(async () => {
    const modules: string[] = [];
    const locations: Record<string, string[]> = {
      LGraphNode: [],
      extractVueNodeData: [],
      requestSlotLayoutSyncForAllNodes: [],
    };
    const componentExports: Record<string, string> = {};
    const describe = (error: unknown) => String(error).replaceAll(location.origin, '');
    let outcome: string;
    try {
      const base = '/extensions/SugarCubes/comfyui/ui/surface/';
      const loader: typeof import('../../../frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.js') =
        await import(base + 'ComfyRuntimeModuleLoader.js');
      const transport: typeof import('../../../frontend/comfyui/ui/surface/ComfyRuntimeAssetRequest.js') =
        await import(base + 'ComfyRuntimeAssetRequest.js');
      const deadline = performance.now() + 20_000;
      await loader.discoverComfyNodes2RuntimeAssets(document, async (url) => {
        if (performance.now() > deadline)
          throw new Error('Diagnostic replay reached its 20-second deadline.');
        const address = new URL(url);
        const path = address.pathname + address.search;
        modules.push(path);
        const source = await transport.fetchComfyRuntimeText(url);
        for (const [name, paths] of Object.entries(locations)) {
          if (source.includes(name)) paths.push(path);
        }
        if (source.includes('LGraphNode')) {
          try {
            loader.buildNativeNodeComponentModule(source, url);
            componentExports[path] = 'native component export found';
          } catch (error) {
            componentExports[path] = describe(error);
          }
        }
        return source;
      });
      outcome = 'resolved';
    } catch (error) {
      outcome = describe(error);
    }
    return { outcome, modules, locations, componentExports };
  });
}
