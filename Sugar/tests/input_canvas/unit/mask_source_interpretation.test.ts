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
/** Prove masks reflect the current channel while the source image stays interpretation-neutral. */
import {
  interpretMaskSource,
  maskSourceImage,
} from '../../../frontend/comfyui/ui/input_canvas/domain/MaskSourcePixels.js';
import {
  decodeCanvasRaster,
  encodeCanvasRaster,
} from '../../../integrations/shared/CanvasRasterEncoding.js';
import { readFileSync } from 'node:fs';
import { featherMaskCoverage } from '../../../frontend/comfyui/ui/input_canvas/domain/MaskCoverageFilters.js';

const vectors = JSON.parse(
  readFileSync('integrations/contracts/mask_file_pixels.json', 'utf8'),
) as {
  encoding: { coverage: number; rgba: number[] }[];
  decoding: { rgba: number[]; channels: number[] }[];
  feather: {
    width: number;
    height: number;
    radiusPixels: number;
    coverage: number[];
    loaderBoxClipped: number[];
  };
};
const channels = ['red', 'green', 'blue', 'alpha'] as const;

test('each image channel produces its real mask and alpha follows Comfy inversion', () => {
  const pixels = vectors.decoding.flatMap((pixel) => pixel.rgba);
  const source = encodeCanvasRaster(vectors.decoding.length, 1, 'rgba8', Uint8Array.from(pixels));
  expect(maskSourceImage(source)).toBe(source);
  for (const [component, channel] of channels.entries())
    expect([...decodeCanvasRaster(interpretMaskSource(source, channel))]).toEqual(
      vectors.decoding.map((pixel) => pixel.channels[component]),
    );
  expect([...decodeCanvasRaster(source)]).toEqual(pixels);
  expect(() => interpretMaskSource(source, 'luminance')).toThrow('Unsupported');
});

test('selection uses one fixed image representation independent of channel settings', () => {
  const coverage = vectors.encoding.map((pixel) => pixel.coverage);
  const source = encodeCanvasRaster(coverage.length, 1, 'coverage8', Uint8Array.from(coverage));
  const image = maskSourceImage(source);
  expect([...decodeCanvasRaster(image)]).toEqual(vectors.encoding.flatMap((pixel) => pixel.rgba));
  for (const channel of channels)
    expect([...decodeCanvasRaster(interpretMaskSource(image, channel))]).toEqual(coverage);
});

test('loader feather uses a cropped pixel-radius box at the edge of its input', () => {
  const { width, height, radiusPixels, coverage, loaderBoxClipped } = vectors.feather;
  expect([...featherMaskCoverage(Uint8Array.from(coverage), width, height, radiusPixels)]).toEqual(
    loaderBoxClipped,
  );
});
