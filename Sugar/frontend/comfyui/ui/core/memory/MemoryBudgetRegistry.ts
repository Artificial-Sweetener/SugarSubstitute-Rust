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
/** Own the page's single allowance for every SugarCubes in-memory cache. */

/**
 * Classify retained bytes by the cost of rebuilding them.
 *
 * 1: display or derived images rebuilt cheaply from retained sources.
 * 2: decoded images that need another decode.
 * 3: encoded or fetched data that needs another transfer.
 */
export type MemoryTier = 1 | 2 | 3;

/** Standalone allowance used until a host supplies its own. */
export const DEFAULT_MEMORY_ALLOWANCE_BYTES = 256 * 1024 * 1024;

const MEMORY_TIERS: readonly MemoryTier[] = [1, 2, 3];

/** One cache's participation in the shared allowance. */
export interface MemoryConsumer {
  /** Stable diagnostic identity, unique within the registry. */
  readonly id: string;
  /** Report every retained byte, pinned entries included. */
  bytes(): number;
  /**
   * Report the use stamp of the least recently used evictable entry in one tier, or null.
   *
   * Stamps come from {@link MemoryBudgetRegistry.stamp}, so they order entries across caches.
   */
  oldestEvictable(tier: MemoryTier): number | null;
  /**
   * Evict least recently used, unpinned entries of one tier until at least `targetBytes`
   * are released or none remain. Pinned (visible or in-use) entries are never evicted.
   *
   * @returns The bytes actually released.
   */
  evict(targetBytes: number, tier: MemoryTier): number;
}

/** Bytes retained by one registered consumer. */
export interface MemoryConsumerUsage {
  readonly id: string;
  readonly bytes: number;
}

/** Page-wide retained bytes, suitable for reporting to a host. */
export interface MemoryUsage {
  readonly usedBytes: number;
  readonly consumers: readonly MemoryConsumerUsage[];
}

/**
 * Enforce one byte allowance across every registered cache.
 *
 * Eviction always takes the lowest tier first and, within a tier, the least recently used entry
 * across all caches. Each host supplies a final byte allowance including any pressure reduction.
 * The standalone browser starts with DEFAULT_MEMORY_ALLOWANCE_BYTES.
 *
 * A host adapter drives {@link setAllowance} and reports {@link usage}; listeners registered with
 * {@link subscribe} learn of usage changes without polling.
 */
export class MemoryBudgetRegistry {
  readonly #consumers = new Map<string, MemoryConsumer>();
  readonly #listeners = new Set<(usage: MemoryUsage) => void>();
  #allowance: number;
  #clock = 0;
  #enforcing = false;
  #notifyQueued = false;

  /** Start with the standalone allowance. */
  constructor(allowanceBytes = DEFAULT_MEMORY_ALLOWANCE_BYTES) {
    this.#allowance = requireBytes(allowanceBytes);
  }

  /** Return a monotonically increasing use stamp shared by every consumer. */
  stamp(): number {
    this.#clock += 1;
    return this.#clock;
  }

  /** Register one consumer; the returned release removes it without evicting its entries. */
  register(consumer: MemoryConsumer): () => void {
    if (this.#consumers.has(consumer.id))
      throw new Error(`Memory consumer '${consumer.id}' is already registered.`);
    this.#consumers.set(consumer.id, consumer);
    this.reconcile();
    return () => {
      if (this.#consumers.get(consumer.id) !== consumer) return;
      this.#consumers.delete(consumer.id);
      this.#queueNotification();
    };
  }

  /** Enforce the effective host grant immediately and on every subsequent growth. */
  setAllowance(allowanceBytes: number): void {
    this.#allowance = requireBytes(allowanceBytes);
    this.#evictTo(this.#allowance);
    this.#queueNotification();
  }

  /** Enforce the current ceiling after a consumer retained new bytes. */
  reconcile(): void {
    this.#evictTo(this.#allowance);
    this.#queueNotification();
  }

  /** Report retained bytes by consumer. */
  usage(): MemoryUsage {
    const consumers = [...this.#consumers.values()].map((consumer) => ({
      id: consumer.id,
      bytes: consumer.bytes(),
    }));
    return {
      usedBytes: consumers.reduce((total, consumer) => total + consumer.bytes, 0),
      consumers,
    };
  }

  /** Observe coalesced usage changes until the returned release is called. */
  subscribe(listener: (usage: MemoryUsage) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Evict lowest tier first, least recently used across consumers, until within `target`. */
  #evictTo(target: number): void {
    // Eviction callbacks may release entries that report back; never re-enter the loop.
    if (this.#enforcing) return;
    this.#enforcing = true;
    try {
      let used = this.#used();
      for (const tier of MEMORY_TIERS) {
        while (used > target) {
          const consumer = this.#oldest(tier);
          if (!consumer) break;
          const released = consumer.evict(1, tier);
          if (released <= 0 && consumer.oldestEvictable(tier) !== null) break;
          used = this.#used();
        }
        if (used <= target) return;
      }
    } finally {
      this.#enforcing = false;
    }
  }

  /** Find the consumer holding the least recently used evictable entry of one tier. */
  #oldest(tier: MemoryTier): MemoryConsumer | null {
    let oldest: MemoryConsumer | null = null;
    let stamp = Number.POSITIVE_INFINITY;
    for (const consumer of this.#consumers.values()) {
      const candidate = consumer.oldestEvictable(tier);
      if (candidate !== null && candidate < stamp) {
        stamp = candidate;
        oldest = consumer;
      }
    }
    return oldest;
  }

  /** Sum the bytes every consumer currently retains. */
  #used(): number {
    let used = 0;
    for (const consumer of this.#consumers.values()) used += consumer.bytes();
    return used;
  }

  /** Publish one usage report per microtask regardless of how many changes occurred. */
  #queueNotification(): void {
    if (this.#notifyQueued || !this.#listeners.size) return;
    this.#notifyQueued = true;
    queueMicrotask(() => {
      this.#notifyQueued = false;
      const usage = this.usage();
      for (const listener of [...this.#listeners]) listener(usage);
    });
  }
}

/** Accept only finite non-negative byte quantities. */
function requireBytes(value: number): number {
  if (!Number.isFinite(value) || value < 0)
    throw new RangeError('Memory allowance must be a non-negative byte count.');
  return value;
}
