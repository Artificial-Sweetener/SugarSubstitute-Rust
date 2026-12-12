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
/** Keep decoded output images alive across canvas attachments and workflow view changes. */
import { CANVAS_IMAGE_BYTE_LIMIT } from '../application/CanvasImageBudget.js';
import { BudgetedMemoryCache } from '../../core/memory/BudgetedMemoryCache.js';
import type { MemoryBudgetRegistry } from '../../core/memory/MemoryBudgetRegistry.js';
import {
  canvasImageBytes,
  type CanvasDecodedImage,
  type CanvasImageInput,
  type CanvasImageLoad,
  type CanvasImageLoadPort,
} from '../domain/CanvasImageResource.js';
import type { BrowserCanvasImagePayload } from './BrowserCanvasImageLoader.js';

type BrowserImagePort = CanvasImageLoadPort<BrowserCanvasImagePayload, HTMLImageElement>;
type DecodedImage = CanvasDecodedImage<HTMLImageElement>;

/** One attachment's loading port; disposing it never destroys images other views may reuse. */
export interface BrowserCanvasAttachmentImages extends BrowserImagePort {
  /** Cancel this attachment's pending loads and return its delivered images to the cache. */
  dispose(): void;
}

/**
 * Own decoded output images for the page lifetime.
 *
 * Every attachment, and therefore every workflow view, borrows images through one shared
 * loader. When a view releases a decoded file or media image it is parked here under its item
 * identity and URL instead of being destroyed, so returning to the view reuses it without
 * another fetch or decode. Displayed images are owned by their attachment and accounted by its
 * admission budget; only parked images are evictable. Live preview frames are never parked.
 */
export class BrowserCanvasDecodedImages {
  readonly #parked: BudgetedMemoryCache<string, DecodedImage>;
  #disposed = false;

  /** Bind the page-lifetime platform loader and memory allowance. */
  constructor(
    private readonly loader: BrowserImagePort & { dispose(): void },
    memory: MemoryBudgetRegistry,
  ) {
    this.#parked = new BudgetedMemoryCache({
      id: 'output-canvas-decoded-images',
      registry: memory,
      release: (image) => image.release(),
    });
  }

  /** Create one attachment's port over the shared decoded images. */
  attachment(): BrowserCanvasAttachmentImages {
    const pending = new Set<CanvasImageLoad<HTMLImageElement>>();
    const delivered = new Set<() => void>();
    let disposed = false;
    return {
      start: (input) => {
        if (disposed || this.#disposed) throw new Error('Canvas image loader is disposed.');
        const key = parkingKey(input);
        const grid =
          key !== null && input.role === 'thumbnail' && input.payload.kind === 'file'
            ? 'grid:' + key
            : null;
        const reduced = grid ? this.#parked.take(grid) : undefined;
        if (reduced)
          return {
            completion: Promise.resolve(this.#lend(reduced, grid, delivered)),
            cancel: () => undefined,
          };
        const parked = key === null ? undefined : this.#parked.take(key);
        const load = parked
          ? { completion: Promise.resolve(parked), cancel: () => undefined }
          : this.loader.start(input);
        let cancelled = false;
        let source: DecodedImage | null = null;
        const completion = async (): Promise<DecodedImage> => {
          let reducing = false;
          try {
            const image = await load.completion;
            if (cancelled || disposed || this.#disposed) {
              image.release();
              throw new Error('Canvas image loading canceled.');
            }
            source = this.#lend(image, key, delivered);
            if (!grid || !needsGridCopy(image)) return source;
            reducing = true;
            const raster = await gridCopy(image);
            if (cancelled || disposed || this.#disposed) {
              raster.release();
              throw new Error('Grid image loading canceled.');
            }
            return this.#lend(raster, grid, delivered);
          } finally {
            if (reducing) source?.release();
          }
        };
        const request = {
          completion: completion().finally(() => {
            pending.delete(request);
          }),
          cancel: () => {
            if (cancelled) return;
            cancelled = true;
            if (source) source.release();
            else load.cancel();
            pending.delete(request);
          },
        };
        pending.add(request);
        return request;
      },
      dispose: () => {
        if (disposed) return;
        disposed = true;
        for (const load of [...pending]) load.cancel();
        pending.clear();
        for (const release of [...delivered]) release();
      },
    };
  }

  /** Report parked images for explicit diagnostics. */
  diagnostics(): { readonly parkedImages: number; readonly parkedBytes: number } {
    return { parkedImages: this.#parked.size, parkedBytes: this.#parked.bytes() };
  }

  /** Release every parked and loading image with the owning document. */
  dispose(): void {
    this.#disposed = true;
    this.#parked.dispose();
    this.loader.dispose();
  }

  /** Hand one decoded image to an attachment whose release parks reusable images. */
  #lend(image: DecodedImage, key: string | null, delivered: Set<() => void>): DecodedImage {
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      delivered.delete(release);
      if (key === null || this.#disposed) {
        image.release();
        return;
      }
      image.handle.remove();
      this.#parked.set(key, image, {
        tier: image.rasterDimensions ? 1 : 2,
        bytes: canvasImageBytes(image.rasterDimensions ?? image.dimensions),
      });
    };
    delivered.add(release);
    return Object.freeze({ ...image, release });
  }
}

/** Identify reusable decoded content; transient live preview frames have no durable identity. */
function parkingKey(input: CanvasImageInput<BrowserCanvasImagePayload>): string | null {
  return input.payload.kind === 'preview'
    ? null
    : JSON.stringify([input.key, input.payload.kind, input.payload.url]);
}

/** Share ordinary frames directly. Larger originals return to the evictable pool after reduction. */
function needsGridCopy(image: DecodedImage): boolean {
  const bytes = canvasImageBytes(image.dimensions);
  return bytes > 1920 * 1080 * 4 && bytes <= CANVAS_IMAGE_BYTE_LIMIT;
}

/** Bound 4K grid storage while preserving the original geometry for inspection and drag. */
async function gridCopy(image: DecodedImage): Promise<DecodedImage> {
  const document = image.handle.ownerDocument;
  const canvas = document.createElement('canvas');
  const { width, height } = image.dimensions;
  const ratio = 1024 / Math.max(width, height);
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Cannot create grid raster.');
  context.drawImage(image.handle, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((value) => {
      if (value) resolve(value);
      else reject(new Error('Cannot encode grid raster.'));
    }),
  );
  const handle = document.createElement('img');
  handle.draggable = false;
  handle.alt = '';
  const url = URL.createObjectURL(blob);
  try {
    handle.src = url;
    await handle.decode();
    return {
      handle,
      dimensions: image.dimensions,
      rasterDimensions: { width: canvas.width, height: canvas.height },
      release: () => {
        handle.remove();
        handle.removeAttribute('src');
      },
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
