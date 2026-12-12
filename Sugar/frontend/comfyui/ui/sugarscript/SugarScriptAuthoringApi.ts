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
/** Call the additive SugarScript authoring endpoint through Comfy's API. */

import { backendFailure } from '../core/BackendFailure.js';
import type { CubeLibraryApi } from '../core/CubeLibraryApi.js';
import type { CubeStackView } from '../cube/chain/CubeStackView.js';
import { readSugarScriptAuthoringResponse } from './SugarScriptAuthoringModels.js';
import type { SugarScriptAuthoringResponse } from './SugarScriptAuthoringModels.js';
import { isRecord } from '../types/common.js';
import {
  readExactIntegerFields,
  type ExactIntegerField,
} from '../workflow/ExactIntegerRelations.js';

/** One compiled script: its plan, its carried metadata, and exact whole numbers. */
export interface CompiledSugarScript extends SugarScriptAuthoringResponse {
  readonly workflowMetadata: Record<string, unknown> | null;
  readonly unsavedOutputs: readonly string[];
  readonly unpublishedOutputs: readonly string[];
  readonly exactIntegers: readonly ExactIntegerField[];
}

/** Own transport and response validation for source-to-native authoring. */
export class SugarScriptAuthoringApi {
  readonly #api: CubeLibraryApi;

  /** Reuse SugarCubes' standard Comfy API adapter. */
  constructor(api: CubeLibraryApi) {
    this.#api = api;
  }

  /**
   * Compile bounded source without mutating or queueing a workflow.
   *
   * The reply carries the script's editor state and exact whole numbers beside the plan.
   */
  async compile(source: string): Promise<CompiledSugarScript> {
    const result = await this.#api.fetchJson('/sugarcubes/v2/sugarscript/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, projection: 'plan' }),
    });
    if (result.response.status !== 200 && result.response.status !== 422) {
      throw new Error(readBackendError(result.data, result.response.status));
    }
    const metadata = 'workflow_metadata' in result.data ? result.data.workflow_metadata : null;
    const authoring = readSugarScriptAuthoringResponse(result.data);
    if (authoring.plan && (!isRecord(metadata) || !isRecord(metadata.extra)))
      throw new TypeError('SugarScript plan has no workflow metadata.');
    const ids = (value: unknown): string[] =>
      Array.isArray(value) ? (value as unknown[]).filter((id) => typeof id === 'string') : [];
    return {
      ...authoring,
      workflowMetadata: isRecord(metadata) ? { extra: metadata.extra } : null,
      unsavedOutputs: ids(isRecord(metadata) ? metadata.unsaved_output_instance_ids : null),
      unpublishedOutputs: ids(isRecord(metadata) ? metadata.unpublished_output_instance_ids : null),
      exactIntegers: readExactIntegerFields(
        'exact_integers' in result.data ? result.data.exact_integers : undefined,
      ),
    };
  }

  /**
   * Write the project script of one serialized workflow, without storing it, and name the
   * mask files its loaders read. The script lists Cubes in the stack the page shows.
   */
  async render(
    workflow: unknown,
    stack: CubeStackView | null,
  ): Promise<{ source: string; maskFiles: readonly { file: string; name: string }[] }> {
    const result = await this.#api.fetchJson('/sugarcubes/v2/sugarscript/render', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(stack ? { workflow, stack } : { workflow }),
    });
    const source = 'source' in result.data ? result.data.source : null;
    if (result.response.status !== 200 || typeof source !== 'string')
      throw new Error(readBackendError(result.data, result.response.status, 'writing'));
    const listed: unknown = 'mask_files' in result.data ? result.data.mask_files : [];
    return {
      source,
      maskFiles: (Array.isArray(listed) ? (listed as unknown[]) : []).flatMap((mask) =>
        isRecord(mask) && typeof mask.file === 'string' && typeof mask.name === 'string'
          ? [{ file: mask.file, name: mask.name }]
          : [],
      ),
    };
  }
}

/** Keep expected backend failures useful without trusting arbitrary response data. */
function readBackendError(
  value: object,
  status: number | undefined,
  action: 'compilation' | 'writing' = 'compilation',
): string {
  return (
    backendFailure(value).text ||
    `SugarScript ${action} failed${status ? ` (${String(status)})` : ''}.`
  );
}
