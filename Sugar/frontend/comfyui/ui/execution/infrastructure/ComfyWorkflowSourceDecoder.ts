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
/** Decode authored source labels and full instance paths from one workflow-owned serialized snapshot. */

import { serializedExecutionPaths } from '../../graph/WorkflowExecutionPaths.js';
import { isRecord, type UnknownRecord } from '../../types/common.js';
import { outputSourceId } from '../domain/ExecutionIdentity.js';
import type { CubeOutputFacts, WorkflowOutputSource } from '../domain/WorkflowOutput.js';
import { resolveCubeModelTitle } from '../../cube/CubeModelTitlePresentation.js';
import { cubeOutputEnabled } from '../../cube/execution/CubeOutputChoices.js';
import { buildCubeOutputExecutionId } from '../../cube/execution/CubeOutputExecutionIdentity.js';
import { readWorkflowSourceSavingPreferences } from '../../output_saving/ComfyWorkflowSavingPreferences.js';
import {
  outputPortLabel,
  resolveSourceSavingPreference,
  workflowSourceLabel,
} from '../../output_saving/domain/SourceSavingPreferences.js';

/** Inventory serialized topology once at a load/submission boundary, never during media or pointer events. */
export function decodeComfyWorkflowSources(workflow: unknown): readonly WorkflowOutputSource[] {
  if (!record(workflow) || !Array.isArray(workflow.nodes)) return Object.freeze([]);
  const preferences = readWorkflowSourceSavingPreferences(workflow);
  const sources: WorkflowOutputSource[] = [];
  const paths = new Set<string>();
  const append = (
    path: string,
    label: string,
    breadcrumb: readonly string[],
    cube?: CubeOutputFacts,
    cubeImage = false,
  ): void => {
    if (paths.has(path)) return;
    paths.add(path);
    sources.push(
      Object.freeze({
        id: outputSourceId(path),
        executionPath: path,
        label,
        breadcrumb: Object.freeze([...breadcrumb]),
        order: sources.length,
        ...(cube ? { cube: Object.freeze(cube) } : {}),
        ...(cubeImage ? { cubeImage: true as const } : {}),
      }),
    );
  };
  const labels: string[] = [];
  for (const { node, path, segments, nested } of serializedExecutionPaths(workflow, 'sources')) {
    const breadcrumb = labels.slice(0, segments.length - 1);
    const properties = record(node.properties) ? node.properties : null;
    const cube = properties?.sugarcubes_kind === 'cube';
    const preference = cube
      ? undefined
      : resolveSourceSavingPreference(
          preferences.get(path),
          properties?.sugarcubes_save_outputs,
          properties?.sugarcubes_output_label,
        );
    const label = workflowSourceLabel(preference, node.title, nested?.name, node.type);
    append(path, label, breadcrumb);
    if (
      nested &&
      cube &&
      cubeOutputEnabled(properties, 'publish') &&
      Array.isArray(nested.outputs)
    ) {
      const outputs = nested.outputs;
      const metadata = record(properties.sugarcubes_cube) ? properties.sugarcubes_cube : null;
      outputs.forEach((output: unknown, slot: number) => {
        const name = outputPortLabel(record(output) ? output.name : null, slot);
        append(
          buildCubeOutputExecutionId(path, slot),
          name,
          [...breadcrumb, label],
          {
            title: label,
            name: resolveCubeModelTitle({ targetModel: metadata?.target_model, title: label })
              .nameText,
            outputName: name,
            outputCount: outputs.length,
          },
          record(output) && output.type === 'IMAGE',
        );
      });
    }
    labels[segments.length - 1] = label;
  }
  return Object.freeze(sources);
}

/** Reject collection values that cannot represent a serialized graph or node. */
function record(value: unknown): value is UnknownRecord {
  return isRecord(value) && !Array.isArray(value);
}
