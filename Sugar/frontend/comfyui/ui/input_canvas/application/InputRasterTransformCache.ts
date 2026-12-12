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
/** Reuse immutable raster work across captures while bounding retained source and result memory. */
import type { CanvasPixelRaster } from '../../../../../integrations/contracts/CanvasProtocol.generated.js';
import { MemoryBudgetRegistry, type MemoryTier } from '../../core/memory/MemoryBudgetRegistry.js';

interface Retained {
  readonly payloads: Set<string>;
  readonly parameters: string;
  readonly remove: () => void;
  touched: number;
  pinned: boolean;
}
interface Entry<T> extends Retained {
  readonly sources: readonly CanvasPixelRaster[];
  readonly promise: Promise<T>;
}

/** Account once for identical encoded pixels shared by a mask, its prepared pair and its upload. */
export class InputRasterTransforms {
  readonly id = 'input.transforms';
  readonly #entries = new Set<Retained>();
  readonly #references = new Map<string, number>();
  readonly #release: () => void;
  // Include the retained promise and entry metadata even for shared, empty payloads.
  #bytes = 0;
  constructor(private readonly registry: MemoryBudgetRegistry) {
    this.#release = registry.register(this);
  }
  /** Include pending source pins in usage reports. */
  bytes(): number {
    return this.#bytes;
  }
  /** Charge new payloads and update an existing entry when its worker returns. */
  retain(entry: Retained, values: readonly string[]): void {
    if (!this.#entries.has(entry)) {
      this.#entries.add(entry);
      this.#bytes += 128 + entry.parameters.length * 2;
    }
    for (const data of values) {
      if (entry.payloads.has(data)) continue;
      entry.payloads.add(data);
      const count = this.#references.get(data) ?? 0;
      if (count === 0) this.#bytes += data.length * 2;
      this.#references.set(data, count + 1);
    }
    this.touch(entry);
    this.registry.reconcile();
  }
  /** Order reuse against other page resources. */
  touch(entry: Retained): void {
    entry.touched = this.registry.stamp();
  }
  /** Forget one transformation, keeping shared payloads while another entry needs them. */
  forget(entry: Retained): void {
    if (!this.#entries.delete(entry)) return;
    entry.remove();
    this.#bytes -= 128 + entry.parameters.length * 2;
    for (const data of entry.payloads) {
      const count = this.#references.get(data);
      if (count === 1) {
        this.#references.delete(data);
        this.#bytes -= data.length * 2;
      } else if (count) this.#references.set(data, count - 1);
    }
  }
  #oldest(): Retained | null {
    let oldest: Retained | null = null;
    for (const entry of this.#entries)
      if (!entry.pinned && (!oldest || entry.touched < oldest.touched)) oldest = entry;
    return oldest;
  }
  /** Completed transformations can be reconstructed from their captured inputs. */
  oldestEvictable(tier: MemoryTier): number | null {
    return tier === 1 ? (this.#oldest()?.touched ?? null) : null;
  }
  /** Release actual unique bytes even if the first victim held only shared pixels. */
  evict(target: number, tier: MemoryTier): number {
    const before = this.#bytes;
    while (tier === 1 && before - this.#bytes < target) {
      const entry = this.#oldest();
      if (!entry) break;
      this.forget(entry);
    }
    return before - this.#bytes;
  }
  /** Notify the page after explicit cleanup outside pressure enforcement. */
  reconcile(): void {
    this.registry.reconcile();
  }
  /** Fence pending completions by removing each entry from its originating store. */
  dispose(): void {
    for (const entry of this.#entries) this.forget(entry);
    this.#release();
  }
}

/** Identify transformations by actual pixels and parameters across captures. */
export class InputRasterTransformCache<T> {
  readonly #entries = new Set<Entry<T>>();
  constructor(
    private readonly pool: InputRasterTransforms,
    private readonly pendingLimit = 16,
  ) {}
  /** Share pending work and reuse completed work only when every input pixel and parameter matches. */
  read(
    sources: readonly CanvasPixelRaster[],
    parameters: string,
    create: () => Promise<T>,
    payloads: (value: T) => readonly string[],
  ): Promise<T> {
    const matches = (entry: Entry<T>): boolean =>
      entry.parameters === parameters &&
      entry.sources.length === sources.length &&
      entry.sources.every((source, index) => {
        const candidate = sources[index];
        return (
          candidate !== undefined &&
          source.width === candidate.width &&
          source.height === candidate.height &&
          source.format === candidate.format &&
          source.data === candidate.data
        );
      });
    let pending = 0;
    for (const entry of this.#entries) {
      if (matches(entry)) {
        this.pool.touch(entry);
        return entry.promise;
      }
      if (entry.pinned) pending++;
    }
    if (pending >= this.pendingLimit)
      return Promise.reject(new Error('Too many pending raster transformations.'));
    let work: Promise<T>;
    try {
      work = create();
    } catch (error: unknown) {
      return Promise.reject(
        error instanceof Error
          ? error
          : new Error('Raster transformation failed.', { cause: error }),
      );
    }
    const entry: Entry<T> = {
      sources: sources.map((source) => Object.freeze({ ...source })),
      parameters,
      touched: 0,
      pinned: true,
      payloads: new Set(),
      remove: () => this.#entries.delete(entry),
      promise: work
        .then((value) => {
          if (this.#entries.has(entry)) {
            entry.pinned = false;
            this.pool.retain(entry, payloads(value));
          }
          return value;
        })
        .catch((error: unknown) => {
          this.pool.forget(entry);
          this.pool.reconcile();
          throw error;
        }),
    };
    this.#entries.add(entry);
    this.pool.retain(
      entry,
      entry.sources.map((source) => source.data),
    );
    return entry.promise;
  }

  /** Unpin work and fence its completion when the owning session ends. */
  clear(): void {
    for (const entry of this.#entries) this.pool.forget(entry);
    this.pool.reconcile();
  }
}
