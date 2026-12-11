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
/**
 * How every model image is shown, on every surface that shows one: field banners, wall tiles,
 * version rows, download thumbnails and recommendation portraits.
 *
 * - The image on screen changes only when its replacement has been decoded, so nothing blanks in
 *   between. A newer replacement supersedes one still decoding.
 * - A replacement that fails leaves the image on screen.
 * - Decoded images are kept by address. An address already decoded is shown at once, wherever it
 *   is asked for again: a tile scrolled back into view, the same model on another surface.
 * - A failed address is tried again only when the record it came from changes: the catalog
 *   publishing the model's image again, or a different address.
 */

/** How many decoded images are kept after the surfaces showing them have gone. */
export const DECODED_MODEL_IMAGES = 512;

/** Decode one image address; resolves whether it can be shown. */
export type ModelImageDecoder = (url: string, record?: unknown) => Promise<boolean>;

const decoded = new Map<string, HTMLImageElement>();
const decoding = new Map<string, Promise<HTMLImageElement | null>>();
const failed = new Map<string, Set<unknown>>();

/** Relative card addresses and absolute editor addresses describe the same immutable pixels. */
function imageAddress(url: string): string {
  return new URL(url, document.baseURI).href;
}

/** Whether an address has been decoded and is still kept. */
export function modelImageDecoded(url: string): boolean {
  return decoded.has(imageAddress(url));
}

/** Forget every kept image; for tests and for a page that is being torn down. */
export function forgetDecodedModelImages(): void {
  decoded.clear();
  decoding.clear();
  failed.clear();
}

/**
 * Decode an image in the browser and keep it. Addresses are content hashes served as immutable,
 * so a kept image never goes stale; surfaces asking for the same address share one decode.
 */
export function decodeModelPixels(
  url: string,
  record: unknown = url,
): Promise<HTMLImageElement | null> {
  const address = imageAddress(url);
  const kept = decoded.get(address);
  if (kept) {
    // Most recently used last, so the oldest is the first to go.
    decoded.delete(address);
    decoded.set(address, kept);
    return Promise.resolve(kept);
  }
  if (failed.get(address)?.has(record)) return Promise.resolve(null);
  const running = decoding.get(address) ?? startModelDecode(url, address);
  return running.then((pixels) => {
    if (pixels) return pixels;
    const records = failed.get(address) ?? new Set<unknown>();
    records.add(record);
    if (records.size > 8) records.delete(records.values().next().value);
    failed.set(address, records);
    if (failed.size > DECODED_MODEL_IMAGES) {
      const oldest = failed.keys().next().value;
      if (oldest) failed.delete(oldest);
    }
    return null;
  });
}

function startModelDecode(url: string, address: string): Promise<HTMLImageElement | null> {
  const image = new Image();
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';
  image.src = url;
  const settled = image.decode().then(
    () => {
      failed.delete(address);
      decoded.set(address, image);
      for (const oldest of decoded.keys()) {
        if (decoded.size <= DECODED_MODEL_IMAGES) break;
        decoded.delete(oldest);
      }
      return image;
    },
    () => null,
  );
  decoding.set(address, settled);
  void settled.then(() => decoding.delete(address));
  return settled;
}

/** A presentation only needs to know whether it can paint the retained address. */
export const decodeModelImage: ModelImageDecoder = async (url, record) =>
  (await decodeModelPixels(url, record)) !== null;

const NEVER = Symbol('never failed');

/** One surface's image. `changed` is called whenever what it should draw changes. */
export class ModelImagePresentation {
  #shown: string | null = null;
  #wanted: string | null = null;
  #failed: unknown = NEVER;
  #pending = false;
  #attempt = 0;
  #disposed = false;

  constructor(
    private readonly changed: () => void,
    private readonly decode: ModelImageDecoder = decodeModelImage,
    private readonly ready: (url: string) => boolean = modelImageDecoded,
  ) {}

  /** The address to draw, or null while there is none to draw. */
  get shown(): string | null {
    return this.#shown;
  }

  /** Whether an image is being decoded with nothing on screen to keep meanwhile. */
  get loading(): boolean {
    return this.#pending && this.#shown === null;
  }

  /** Whether there is nothing to draw because the wanted image cannot be shown. */
  get unavailable(): boolean {
    return this.#shown === null && !this.#pending;
  }

  /**
   * Ask for `url`, which came from `record`. Asking again for an address that failed does nothing
   * until it comes from a different record.
   */
  show(url: string | null, record: unknown = url): void {
    if (this.#disposed) return;
    if (url === this.#wanted && (this.#failed === NEVER || this.#failed === record)) return;
    this.#wanted = url;
    this.#failed = NEVER;
    const attempt = ++this.#attempt;
    if (url === null) {
      this.#pending = false;
      this.#shown = null;
      this.changed();
      return;
    }
    if (this.ready(url)) {
      this.#pending = false;
      this.#shown = url;
      this.changed();
      return;
    }
    this.#pending = true;
    this.changed();
    void this.decode(url, record).then((shown) => {
      if (this.#disposed || attempt !== this.#attempt) return;
      this.#pending = false;
      if (shown) this.#shown = url;
      else this.#failed = record;
      this.changed();
    });
  }

  /** Stop reporting; a decode still running keeps its image for the next surface that asks. */
  dispose(): void {
    this.#disposed = true;
  }
}
