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
/** Compose model discovery and background file changes against a single native catalog. */
import type { ModelApiFetch } from './ModelApiTransport.js';
import { ModelCatalogClient } from './ModelCatalogClient.js';
import { ModelDiscoveryClient } from './ModelDiscoveryClient.js';
import { refreshComfyModelChoices, refreshDiscoveredModelChoices } from './ComfyModelChoices.js';

/** Keep explicit installation feedback separate from routine file discovery. */
export function createModelCatalogServices(
  app: unknown,
  fetchApi: ModelApiFetch,
  reportFailure: (message: string) => void,
) {
  const modelCatalog = new ModelCatalogClient(fetchApi, () =>
    refreshDiscoveredModelChoices(app, () =>
      reportFailure(
        'ComfyUI could not update the model choices. Refresh the model list to try again.',
      ),
    ),
  );
  const modelDiscovery = new ModelDiscoveryClient(fetchApi, async () => {
    await refreshComfyModelChoices(app);
    await modelCatalog.load(true);
  });
  return { modelCatalog, modelDiscovery };
}
