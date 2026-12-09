import { CubeEmbeddedDefinitionStager } from '../graph/CubeEmbeddedDefinitionStager.js';
import { ComfyCubeVersionReplacementAdapter } from './ComfyCubeVersionReplacementAdapter.js';
import { ComfyCubeVersionSelectionAdapter } from './ComfyCubeVersionSelectionAdapter.js';
import { CubeVersionSwitchService } from './CubeVersionSwitchService.js';
/** Build one version switch that keeps the replaced Cube's selection and connections. */
export function createComfyCubeVersionSwitch(options) {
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
