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
/** Resolve semantic title icons for shared projected cards without altering node state. */
import { comfyWidgetType } from '../graph/ComfyWidgetType.js';
import { comfyWidgetOptions } from '../graph/ComfyWidgetOptions.js';
import { trimmedComfyClassName } from '../graph/ComfyNodeType.js';
import { comfyWidgetName, comfyNodeWidgets } from '../graph/ComfyNodeWidgets.js';
import type { ComfyNode } from '../types/graph.js';
import { cubeFacePromptRole, findCubeFacePromptWidget } from './CubeFacePromptPolicy.js';
import { isCubeFaceSamplerWorker } from './CubeFaceNodeSemantics.js';

export type NodeCardIcon =
  | 'application'
  | 'edit'
  | 'eraser'
  | 'folder'
  | 'model'
  | 'palette'
  | 'photo';

const classIcons: Readonly<Record<string, NodeCardIcon>> = {
  LoadImage: 'folder',
  LoadImageMask: 'folder',
  'SimpleSyrup.LoadMaskBatch': 'folder',
  EmptyLatentImage: 'photo',
  KSampler: 'application',
  DetailerForEach: 'application',
  'SimpleSyrup.PromptEncodeStyle': 'edit',
  VectorscopeCC: 'palette',
  VAELoader: 'model',
  CheckpointLoaderSimple: 'model',
};

const modelClasses = new Set([
  'UpscaleModelLoader',
  'UltralyticsDetectorProvider',
  'SimpleSyrup.LoadUltralyticsModel',
]);

/** Prefer prompt/class semantics and sampler contracts before a model-picker fallback. */
export function resolveNodeCardIcon(node: ComfyNode): NodeCardIcon | null {
  if (findCubeFacePromptWidget(node))
    return cubeFacePromptRole(node) === 'negative' ? 'eraser' : 'edit';
  const classType = trimmedComfyClassName(node);
  const explicit = Object.hasOwn(classIcons, classType) ? classIcons[classType] : undefined;
  if (explicit) return explicit;
  if (isCubeFaceSamplerWorker(node)) return 'application';
  if (
    (comfyNodeWidgets(node) ?? []).some((widget) => {
      if (comfyWidgetType(widget) !== 'combo' && !Array.isArray(comfyWidgetOptions(widget)?.values))
        return false;
      const name = comfyWidgetName(widget).trim().toLowerCase();
      return (
        name === 'vae_name' ||
        (name === 'vae' && classType.startsWith('SimpleSyrup.')) ||
        (name === 'model_name' && modelClasses.has(classType)) ||
        /checkpoint|ckpt|lora|unet|diffusion|control_?net|clip|text_encoder/.test(name)
      );
    })
  )
    return 'model';
  return null;
}
