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
/** Compose the services that switch a placed Cube to another released version. */
import type { ComfyCubeRuntimeCaches } from '../ComfyCubeRuntimeCaches.js';
import type { CubeConstructionService } from '../CubeConstructionService.js';
import type { CubeSubgraphRegistrar } from '../CubeSubgraphRegistrar.js';
import { CubeEmbeddedDefinitionStager } from '../graph/CubeEmbeddedDefinitionStager.js';
import { ComfyCubeVersionReplacementAdapter } from './ComfyCubeVersionReplacementAdapter.js';
import { ComfyCubeVersionSelectionAdapter } from './ComfyCubeVersionSelectionAdapter.js';
import { CubeVersionSwitchService } from './CubeVersionSwitchService.js';

type ReplacementOptions = ConstructorParameters<typeof ComfyCubeVersionReplacementAdapter>[0];
type SelectionOptions = ConstructorParameters<typeof ComfyCubeVersionSelectionAdapter>[0];

/** The graph owners a version switch replaces a Cube through. */
export interface ComfyCubeVersionRuntimeOptions extends Omit<ReplacementOptions, 'selection'> {
  caches: Pick<ComfyCubeRuntimeCaches, 'versionAvailability' | 'versionRepository'>;
  selection: SelectionOptions;
  construction: CubeConstructionService;
  registrar: CubeSubgraphRegistrar;
  createId(): string;
}

/** Build one version switch that keeps the replaced Cube's selection and connections. */
export function createComfyCubeVersionSwitch(
  options: ComfyCubeVersionRuntimeOptions,
): CubeVersionSwitchService {
  return new CubeVersionSwitchService({
    availability: options.caches.versionAvailability,
    repository: options.caches.versionRepository,
    construction: options.construction,
    replacement: new ComfyCubeVersionReplacementAdapter({
      graph: options.graph,
      catalog: options.catalog,
      history: options.history,
      selection: new ComfyCubeVersionSelectionAdapter(options.selection),
      logger: options.logger,
    }),
    definitions: new CubeEmbeddedDefinitionStager({
      registrar: options.registrar,
      createId: options.createId,
    }),
  });
}
