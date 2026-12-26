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
/** Express output identities in the host surface contract's identity space. */
import type { CanvasSurfaceCapabilities } from '../../../../../integrations/contracts/CanvasSurface.js';
import { isCanvasSurfaceComparison } from '../../core/embedded/CanvasRuntime.js';
import { comfyFileViewPath } from '../../core/ComfyFileView.js';
import { comfyMediaRelativePath } from '../../execution/infrastructure/ComfyMediaDecoder.js';
import type { WorkflowOutputItem } from '../../execution/domain/WorkflowOutput.js';

type ImageFormats = CanvasSurfaceCapabilities['imageFormats'];
const extensions: Readonly<Record<ImageFormats[number], readonly string[]>> = {
  png: ['png'],
  jpeg: ['jpg', 'jpeg'],
  webp: ['webp'],
};

/** Qualify a live or restored file for the negotiated image decoder and the selected wire operation. */
export function nativeCanvasImage(
  item: WorkflowOutputItem,
  formats: ImageFormats,
  overview: boolean,
): boolean {
  if (item.mediaKind !== 'image' || item.unavailable || item.file.type === 'input') return false;
  const itemId = nativeCanvasItemId(item.id);
  if (
    !isCanvasSurfaceComparison({ itemId, file: item.file }) ||
    (overview && Array.from(itemId).length > 1024)
  )
    return false;
  const filename = comfyMediaRelativePath(item.file.filename, false);
  const subfolder = comfyMediaRelativePath(item.file.subfolder, true);
  if (!filename || subfolder === null || filename.includes('..')) return false;
  const leaf = filename.split('/').at(-1) ?? '';
  const dot = leaf.lastIndexOf('.');
  if (
    dot <= 0 ||
    !formats.some((format) => extensions[format].includes(leaf.slice(dot + 1).toLowerCase()))
  )
    return false;
  return comfyFileViewPath({ filename, subfolder, type: item.file.type }, 'api').length <= 8192;
}

/**
 * Name one output image to the native host. The surface contract admits only `result:` identities,
 * but an image restored from a desktop session keeps its durable artifact UUID as its page identity
 * so retained-media lookup stays exact. The host treats the identity as an opaque key, so the prefix
 * carries the UUID into the contract's space without ever colliding with a live job's JSON identity.
 */
export function nativeCanvasItemId(id: string): `result:${string}` {
  return isResultIdentity(id) ? id : `result:${id}`;
}

/** Whether an identity already lives in the host contract's `result:` space. */
function isResultIdentity(id: string): id is `result:${string}` {
  return id.startsWith('result:');
}
