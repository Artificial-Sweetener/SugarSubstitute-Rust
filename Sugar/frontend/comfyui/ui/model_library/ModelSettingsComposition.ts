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
/** Compose the settings of the model library: its folder, providers, their cache and update checks. */
import type { ComfyBackgroundReads } from '../core/ComfyBackgroundReads.js';
import type { CubeHostFeedback } from '../core/CubeHostFeedback.js';
import type { ModelApiFetch } from './ModelApiTransport.js';
import type { ModelCatalogClient } from './ModelCatalogClient.js';
import { ModelLibrarySettings } from './ModelLibrarySettings.js';
import { ModelProviderCacheClient } from './ModelProviderCacheClient.js';
import { ModelProviderCacheSettings } from './ModelProviderCacheSettings.js';
import { ModelProviderPreferenceClient } from './ModelProviderPreferences.js';
import { ModelProviderSettings } from './ModelProviderSettings.js';
import { ModelRootClient } from './ModelRootClient.js';
import type { ModelUpdateClient } from './ModelUpdateClient.js';
import { ModelUpdateSettings } from './ModelUpdateSettings.js';

export interface ModelSettingsOptions {
  readonly app: unknown;
  readonly catalog: ModelCatalogClient;
  readonly updates: ModelUpdateClient;
  readonly reads: ComfyBackgroundReads;
  readonly feedback: Pick<CubeHostFeedback, 'failure'>;
}

/** Every page of these settings reports a refusal under its own title. */
export function createModelSettings(
  fetchApi: ModelApiFetch,
  options: ModelSettingsOptions,
): { setup(): void } {
  const { app, catalog, updates, reads, feedback } = options;
  const library = new ModelLibrarySettings({
    app,
    catalog,
    roots: new ModelRootClient(fetchApi),
    reads,
    reportError: feedback.failure(
      'SugarCubes model library settings failed',
      'Model library unavailable',
    ),
  });
  const updateChecks = new ModelUpdateSettings(
    updates,
    reads,
    feedback.failure('SugarCubes model update failed', 'Model updates unavailable'),
  );
  const providers = new ModelProviderSettings(
    new ModelProviderPreferenceClient(fetchApi),
    reads,
    feedback.failure('SugarCubes model provider settings failed', 'Model provider settings'),
  );
  const providerCache = new ModelProviderCacheSettings(
    new ModelProviderCacheClient(fetchApi),
    feedback.failure('SugarCubes model cache settings failed', 'Model cache'),
  );
  return {
    setup() {
      library.setup();
      updateChecks.setup(app);
      providers.setup(app);
      providerCache.setup(app);
    },
  };
}
