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
/** Coordinate picks by source, independently of the order in which a prompt names them. */
import { requireValue } from '../../../core/src/required.js';
import { wildcardDigest } from './generation-digest.js';

/** Share one base row per seed and canonical source across all spellings and CSV columns. */
export class WildcardSelectionContext {
  private readonly seeds = new Set<string | null>();
  private readonly bases = new Map<string, number>();
  private readonly offsets = new Map<string, number>();
  private readonly entropySeed: string | null;

  /** Capture the host entropy integer for a pass without an authored seed. */
  constructor(entropySeed: string | null) {
    this.entropySeed = entropySeed;
  }

  /** Derive each choice independently, keeping the generation pass's resource bounds. */
  select(
    seed: string | null,
    form: 'simple' | 'csv',
    sourceId: string,
    count: number,
    tag: string | null,
  ): number | null {
    if (!this.seeds.has(seed) && this.seeds.size >= 64) return null;
    this.seeds.add(seed);
    const integer = seed ?? requireValue(this.entropySeed, 'generation-selection');
    const key = [integer, form, sourceId].join(':');
    let base = this.bases.get(key);
    if (base === undefined) {
      if (this.bases.size >= 16384) return null;
      base = Number(wildcardDigest(key) % BigInt(count));
      this.bases.set(key, base);
    }
    if (tag === null) return base;
    const tagKey = JSON.stringify([key, tag]);
    let offset = this.offsets.get(tagKey);
    if (offset === undefined) {
      if (this.offsets.size >= 16384) return null;
      // Every tag gets an independent seeded draw, including numeric tags.
      offset = Number(wildcardDigest(tagKey) % BigInt(count));
      this.offsets.set(tagKey, offset);
    }
    return (base + offset) % count;
  }

  /** Retire every coordinated choice at the generation pass boundary. */
  dispose(): void {
    this.seeds.clear();
    this.bases.clear();
    this.offsets.clear();
  }
}
