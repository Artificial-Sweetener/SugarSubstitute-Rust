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
/** Bundle portable canvas mechanics for browser consumers without native editor dependencies. */
export { CanvasClient } from '../../../../../integrations/shared/CanvasClient.js';
export {
  MAX_CANVAS_IMAGE_BYTES,
  MAX_CANVAS_IMAGE_PIXELS,
  canvasPngDimensions,
} from '../../../../../integrations/shared/CanvasImagePolicy.js';
export { encodeCanvasImage } from '../../../../../integrations/shared/CanvasImageEncoding.js';
export { encodeCanvasBytes } from '../../../../../integrations/shared/CanvasByteEncoding.js';
export { CANVAS_PREVIEW_CHUNK_BYTES } from '../../../../../integrations/shared/CanvasSurfacePreview.js';
export { prepareCanvasImagePatch } from '../../../../../integrations/shared/CanvasImageRegions.js';
export {
  cropCanvasImageRegion,
  resolveCanvasImageRegion,
} from '../../../../../integrations/shared/CanvasImageRegionCrop.js';
export { CanvasCancellation } from '../../../../../integrations/shared/CanvasCancellation.js';
export { negotiatesCanvasSurfaceInspection } from '../../../../../integrations/shared/CanvasSurfaceViewport.js';
export {
  canvasSurfaceBackdropLimit,
  negotiatesCanvasSurfaceBackdrop,
} from '../../../../../integrations/shared/CanvasSurfaceBackdrop.js';
export { negotiatesCanvasSurfaceComparison } from '../../../../../integrations/shared/CanvasSurfaceComparison.js';
export {
  CANVAS_SURFACE_OVERVIEW_CELLS,
  LEGACY_CANVAS_OVERVIEW_CELLS,
  fittingCanvasSurfaceOverviewCells,
  type PackedCanvasOverviewRequest,
} from '../../../../../integrations/shared/CanvasSurfaceOverview.js';
export {
  CANVAS_SURFACE_OCCLUSIONS,
  CANVAS_SURFACE_OCCLUSION_EXTENT,
} from '../../../../../integrations/shared/CanvasSurfaceOcclusion.js';
export { WEB_CANVAS } from '../../../../../integrations/contracts/CanvasHost.js';
export { CanvasMaskClient } from '../../../../../integrations/shared/CanvasMaskClient.js';
export {
  encodeMaskPixels,
  decodeMaskPixels,
} from '../../../../../integrations/shared/CanvasMaskPixels.js';
export { isCanvasMaskReference } from '../../../../../integrations/shared/CanvasMasksValidation.generated.js';
export type { CanvasSourceHost } from '../../../../../integrations/contracts/CanvasSources.js';
export type {
  CanvasDocument,
  CanvasPixelRaster,
  CanvasInputTarget,
  CanvasInputSource,
  CanvasSourceTarget,
  CanvasSourceLayer,
  CanvasSourceContext,
  CanvasSourceSnapshot,
  CanvasSourceQuery,
  CanvasSourceResult,
  CanvasSourceChange,
} from '../../../../../integrations/contracts/CanvasProtocol.generated.js';
export {
  isCanvasInputTarget,
  isCanvasInputSource,
  isCanvasPixelRaster,
} from '../../../../../integrations/shared/CanvasValidation.generated.js';
export {
  isCanvasSurfaceComparison,
  isCanvasSurfaceGeometry,
} from '../../../../../integrations/shared/CanvasSurfaceValidation.generated.js';
export {
  encodeCanvasRaster,
  decodeCanvasRaster,
  canvasRasterByteLength,
  MAX_CANVAS_RASTER_BYTES,
} from '../../../../../integrations/shared/CanvasRasterEncoding.js';
export {
  canvasInputSourceKey,
  canvasSourceTargetKey,
  sameCanvasSourceDocument,
} from '../../../../../integrations/shared/CanvasSourceIdentity.js';
export type { CanvasMaskHost } from '../../../../../integrations/contracts/CanvasMasks.js';
export type {
  CanvasMaskMessage,
  CanvasMaskCommand,
  CanvasMaskResult,
  CanvasMaskReference,
  CanvasMaskPixels,
  CanvasMaskSnapshot,
  CanvasMaskChanged,
} from '../../../../../integrations/contracts/CanvasMasksProtocol.generated.js';
export type {
  CanvasHost,
  CanvasLayerHost,
  CanvasCancellationSource,
} from '../../../../../integrations/contracts/CanvasHost.js';
export type {
  CanvasMessage,
  CanvasContext,
  CanvasDescriptor,
  CanvasInsertImage,
  CanvasInsertResult,
  CanvasEncodedImage,
} from '../../../../../integrations/contracts/CanvasProtocol.generated.js';

export type {
  CanvasAdapter,
  CanvasOutputBinding,
} from '../../../../../integrations/contracts/CanvasAdapter.js';
export type { CanvasGeometryHost } from '../../../../../integrations/contracts/CanvasGeometry.js';
export {
  canvasSizingProposal,
  constrainCanvasDimension,
} from '../../../../../integrations/shared/CanvasDimensions.js';
