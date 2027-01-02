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
/** Project independently bound upload fields into detached normal and Cube execution candidates. */
import { isPromptLink } from '../../graph/ExecutionLink.js';
import { serializedExecutionPaths } from '../../graph/WorkflowExecutionPaths.js';
import { comfySocketName } from '../../graph/ComfySocketName.js';
import {
  comfySocketLinks,
  hasComfySocketLink,
  hasComfySocketLinkArray,
} from '../../graph/ComfySocketLinks.js';
import { isRecord } from '../../types/common.js';
import type { ComfyInputLoaders } from './ComfyInputLoaders.js';
import { MASK_BINDING_KEY, IMAGE_BINDING_KEY, type InputBinding } from '../domain/InputBinding.js';
import type { InputLoader, InputPreviewSettings } from '../domain/InputLoader.js';
import { inputLoaderSettings } from '../domain/InputLoaderSettings.js';
import { withInputBinding } from './InputBindingMetadata.js';
/** Identify a field independently from its node's compiled prompt path. */
export interface InputWorkflowTarget {
  readonly key: string;
  readonly nodePath: string;
  readonly settings: InputPreviewSettings;
  readonly unresolvedSettings: readonly string[];
  readonly maskOutput: boolean;
  readonly binding: InputBinding;
  readonly loader: InputLoader;
  apply(files: readonly string[]): void;
}
/** Validate stale bindings even when the workflow has no upload fields left. */
function* inputNodes(workflow: Record<string, unknown>, loaders: ComfyInputLoaders) {
  for (const { node, path: key } of serializedExecutionPaths(workflow, 'inputs')) {
    const fields = loaders.all(typeof node.type === 'string' ? node.type : '');
    const properties = isRecord(node.properties) ? node.properties : {};
    if (!fields.length) {
      if (
        Object.hasOwn(properties, MASK_BINDING_KEY) ||
        Object.hasOwn(properties, IMAGE_BINDING_KEY)
      )
        throw new Error('The bound source loader definition changed.');
      continue;
    }
    yield { node, key, fields, properties };
  }
}

/** Freeze authored sources before asynchronous capture without changing graph topology or native loader settings. */
export async function inputWorkflowProjection(
  payload: unknown,
  loaders: ComfyInputLoaders,
  resolve: (
    properties: unknown,
    loader: InputLoader,
    files: readonly string[],
  ) => Promise<InputBinding | null>,
): Promise<{ payload: unknown; targets: readonly InputWorkflowTarget[] }> {
  if (!isRecord(payload) || !isRecord(payload.workflow)) return { payload, targets: [] };
  // Scene prompts already have a snapshot. Only detach it for upload fields we might rewrite.
  if (inputNodes(payload.workflow, loaders).next().done) return { payload, targets: [] };
  const copy: unknown = JSON.parse(JSON.stringify(payload));
  if (!isRecord(copy) || !isRecord(copy.workflow)) return { payload, targets: [] };
  const workflow = copy.workflow,
    output = isRecord(copy.output) ? copy.output : null;
  const targets: InputWorkflowTarget[] = [];
  const assetPorts = loaders.assetPorts();
  for (const { node, key, fields, properties } of inputNodes(workflow, loaders)) {
    const savedImages = properties[IMAGE_BINDING_KEY];
    if (
      isRecord(savedImages) &&
      isRecord(savedImages.fields) &&
      Object.keys(savedImages.fields).some(
        (field) => !fields.some((loader) => loader.kind === 'image' && loader.field === field),
      )
    )
      throw new Error('The bound image source field changed.');
    const compiled = output?.[key];
    if (output && !isRecord(compiled)) continue;
    for (const loader of fields) {
      if (isRecord(compiled) && compiled.class_type !== loader.classType)
        throw new Error('The compiled source loader identity changed.');
      const inputs = isRecord(compiled) && isRecord(compiled.inputs) ? compiled.inputs : null;
      const existing = inputs?.[loader.field];
      // A connection decides the field, as it does for every other widget in Comfy.
      if (isPromptLink(existing)) continue;
      // Comfy compiles a link from a primitive to its value, so the saved socket still tells
      // that the field is connected and its compiled value stands.
      if (
        Array.isArray(node.inputs) &&
        node.inputs.some(
          (input: unknown) =>
            isRecord(input) && comfySocketName(input) === loader.field && hasComfySocketLink(input),
        )
      )
        continue;
      const values = isRecord(node.sugarcubes_widget_values) ? node.sugarcubes_widget_values : {};
      const authored = values[loader.field];
      const files =
        typeof authored === 'string'
          ? authored
            ? [authored]
            : []
          : Array.isArray(authored)
            ? authored
            : null;
      const binding = await resolve(
        node.properties,
        loader,
        files?.filter((file): file is string => typeof file === 'string') ?? [],
      );
      if (!binding) continue;
      if (loader.field !== binding.field)
        throw new Error('The bound source loader definition changed.');
      if (files !== null && JSON.stringify(files) !== JSON.stringify(binding.files)) continue;
      targets.push({
        key: JSON.stringify([key, loader.field]),
        nodePath: key,
        settings: inputLoaderSettings(loader, { ...values, ...(inputs ?? {}) }),
        maskOutput:
          loader.kind === 'image' &&
          (assetPorts.get(loader.classType)?.outputs ?? []).some((kind, slot) => {
            if (kind !== 'mask') return false;
            if (output)
              return Object.values(output).some(
                (value) =>
                  isRecord(value) &&
                  isRecord(value.inputs) &&
                  Object.values(value.inputs).some(
                    (input) => isPromptLink(input) && input[0] === key && input[1] === slot,
                  ),
              );
            const socket = Array.isArray(node.outputs) ? node.outputs[slot] : null;
            return (
              isRecord(socket) &&
              hasComfySocketLinkArray(socket) &&
              comfySocketLinks(socket).length > 0
            );
          }),
        unresolvedSettings: Object.freeze(
          inputs
            ? Object.entries(inputs)
                .filter(([name, value]) => name !== loader.field && isPromptLink(value))
                .map(([name]) => name)
            : Array.isArray(node.inputs)
              ? node.inputs
                  .filter(isRecord)
                  .filter(
                    (input) => comfySocketName(input) !== loader.field && hasComfySocketLink(input),
                  )
                  .map((input) => String(comfySocketName(input)))
              : [],
        ),
        binding,
        loader,
        apply: (files) => {
          if (!loader.ordered && files.length !== 1)
            throw new Error('A scalar source loader requires exactly one input.');
          const value = loader.ordered ? [...files] : files[0];
          const current = isRecord(node.sugarcubes_widget_values)
            ? node.sugarcubes_widget_values
            : {};
          node.sugarcubes_widget_values = { ...current, [loader.field]: value };
          node.properties = withInputBinding(node.properties, loader.kind, binding);
          // Comfy interprets bare lists as graph links, including native multiselect filenames.
          if (inputs) inputs[loader.field] = loader.ordered ? { __value__: value } : value;
        },
      });
    }
  }

  return { payload: copy, targets };
}
