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
/** Prepared prefix intervals plus rank minima return top matches without catalog traversal during lookup. */
import { requireValue } from '../../../core/src/required.js';
import { compareScalarText } from './scalar.js';

/**
 * Keys in lexical order with the rank each holds and a range-minimum tree over those ranks.
 *
 * Plain arrays, so a worker can prepare the table and a page can search it without rebuilding.
 */
export interface RankedPrefixTable {
  /** The keys in lexical order. */
  readonly keys: readonly string[];
  /** The original rank of the key at each lexical position. */
  readonly ranks: Int32Array;
  /** The lexical position with the best rank under each tree node; -1 where a node is empty. */
  readonly minima: Int32Array;
}

/** Order keys given in rank order lexically and build their minimum tree once. */
export function prepareRankedPrefixTable(rankedKeys: readonly string[]): RankedPrefixTable {
  const order = rankedKeys
    .map((key, rank) => ({ key, rank }))
    .sort((a, b) => compareScalarText(a.key, b.key));
  const ranks = Int32Array.from(order, (entry) => entry.rank);
  const size = 2 ** Math.ceil(Math.log2(Math.max(1, order.length)));
  const minima = new Int32Array(size * 2).fill(-1);
  for (let index = 0; index < order.length; index++) minima[size + index] = index;
  for (let index = size - 1; index > 0; index--)
    minima[index] = betterRank(
      ranks,
      requireValue(minima[index * 2], 'ranked-prefix'),
      requireValue(minima[index * 2 + 1], 'ranked-prefix'),
    );
  return { keys: order.map((entry) => entry.key), ranks, minima };
}

/** Select the lexical position with the lower original rank, treating -1 as absent. */
function betterRank(ranks: Int32Array, left: number, right: number): number {
  return left < 0
    ? right
    : right < 0
      ? left
      : requireValue(ranks[left], 'ranked-prefix') < requireValue(ranks[right], 'ranked-prefix')
        ? left
        : right;
}

/** Immutable range-minimum index; query cost depends on prefix length/result count and logarithmic catalog size. */
export class RankedPrefixIndex<T> {
  private readonly ranks: Int32Array;
  private readonly minima: Int32Array;
  private readonly size: number;
  private readonly count: number;
  private readonly keyAt: (position: number) => string;
  private readonly valueAt: (rank: number) => T;
  /**
   * Search a prepared table whose keys are read by lexical position and values by rank.
   *
   * @param table Ranks and minima prepared by `prepareRankedPrefixTable`.
   * @param keyAt The key at a lexical position, as the table ordered it.
   * @param valueAt The value of an original rank.
   */
  constructor(
    table: Pick<RankedPrefixTable, 'ranks' | 'minima'>,
    keyAt: (position: number) => string,
    valueAt: (rank: number) => T,
  ) {
    this.keyAt = keyAt;
    this.valueAt = valueAt;
    this.ranks = table.ranks;
    this.minima = table.minima;
    this.size = table.minima.length / 2;
    this.count = table.ranks.length;
  }
  /** Index ranked values by the key each one derives. */
  static of<T>(ranked: readonly T[], key: (value: T) => string): RankedPrefixIndex<T> {
    const table = prepareRankedPrefixTable(ranked.map(key));
    return new RankedPrefixIndex(
      table,
      (position) => requireValue(table.keys[position], 'ranked-prefix'),
      (rank) => requireValue(ranked[rank], 'ranked-prefix'),
    );
  }
  /** Select the lower original rank, treating an empty range as absent. */
  private best(left: number, right: number): number {
    return betterRank(this.ranks, left, right);
  }
  /** Find the highest-ranked lexical entry in one half-open interval. */
  private minimum(from: number, to: number): number {
    let lower = from + this.size,
      upper = to + this.size,
      result = -1;
    while (lower < upper) {
      if (lower & 1)
        result = this.best(result, requireValue(this.minima[lower++], 'ranked-prefix'));
      if (upper & 1)
        result = this.best(result, requireValue(this.minima[--upper], 'ranked-prefix'));
      lower >>>= 1;
      upper >>>= 1;
    }
    return result;
  }
  /** Return the next ranked row from a bounded set of disjoint candidate intervals. */
  search(prefix: string, limit: number): readonly T[] {
    let lower = this.lowerBound(prefix),
      upper = this.count;
    const from = lower;
    while (lower < upper) {
      const middle = (lower + upper) >>> 1;
      if (this.keyAt(middle).startsWith(prefix)) lower = middle + 1;
      else upper = middle;
    }
    const pending = [{ from, to: lower, best: this.minimum(from, lower) }];
    const result: T[] = [];
    while (result.length < limit && pending.length) {
      let chosen = -1,
        best = -1;
      for (let index = 0; index < pending.length; index++) {
        const candidate = requireValue(pending[index], 'ranked-prefix').best;
        if (candidate >= 0 && (best < 0 || this.best(best, candidate) === candidate)) {
          chosen = index;
          best = candidate;
        }
      }
      if (chosen < 0) break;
      const interval = requireValue(pending.splice(chosen, 1)[0], 'ranked-prefix');
      result.push(this.valueAt(requireValue(this.ranks[best], 'ranked-prefix')));
      if (interval.from < best)
        pending.push({
          from: interval.from,
          to: best,
          best: this.minimum(interval.from, best),
        });
      if (best + 1 < interval.to)
        pending.push({
          from: best + 1,
          to: interval.to,
          best: this.minimum(best + 1, interval.to),
        });
    }
    return Object.freeze(result);
  }
  /** Whether a key equal to `key` is indexed. */
  has(key: string): boolean {
    const position = this.lowerBound(key);
    return position < this.count && this.keyAt(position) === key;
  }
  /** The first lexical position whose key does not sort before `key`. */
  private lowerBound(key: string): number {
    let lower = 0,
      upper = this.count;
    while (lower < upper) {
      const middle = (lower + upper) >>> 1;
      if (compareScalarText(this.keyAt(middle), key) < 0) lower = middle + 1;
      else upper = middle;
    }
    return lower;
  }
}
