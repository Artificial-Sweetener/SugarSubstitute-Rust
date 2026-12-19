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
 * One validated immutable catalog owns merge, ranking, prefix preparation and bounded result reuse.
 *
 * Preparation packs the catalog into strings and typed arrays, so a worker can prepare it and a
 * page can open it without repeating any of the work.
 */
import { requireValue } from '../../../core/src/required.js';
import {
  caseFold,
  normalizeTagIdentity,
  normalizeTagPrefix,
  tagLexiconOf,
  tagLexiconWords,
} from '../../../core/src/index.js';
import { strip, whitespace } from '../../../core/src/prompt/text.js';
import type { TagCatalogInput, TagCompletionCatalog, TagSuggestion } from './contracts.js';
import { prepareRankedPrefixTable, RankedPrefixIndex } from '../text/ranked-prefix.js';
import { compareScalarText, scalarTextLength } from '../text/scalar.js';

/** A prepared tag catalog as strings and typed arrays, which a worker can send to a page. */
export interface PackedTagCatalog {
  readonly revision: string;
  /** The ranked display tags, concatenated; `tagEnds` marks where each one ends. */
  readonly tags: string;
  readonly tagEnds: Uint32Array;
  /** Each ranked tag's popularity; NaN where it has none. */
  readonly popularity: Float64Array;
  /** How many leading ranked tags are the person's custom tags. */
  readonly customCount: number;
  /** The normalized identities in lexical order, concatenated; `keyEnds` marks their ends. */
  readonly keys: string;
  readonly keyEnds: Uint32Array;
  /** The rank of the identity at each lexical position, and the minimum tree over those ranks. */
  readonly ranks: Int32Array;
  readonly minima: Int32Array;
  /** Every word of every identity, once each in lexical order, concatenated. */
  readonly words: string;
  readonly wordEnds: Uint32Array;
}
const empty: readonly TagSuggestion[] = Object.freeze([]);
/** Validate a closed decoded record without interpreting unexpected host fields. */
function record(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).sort().join() === [...keys].sort().join()
  );
}
/** Keep catalog text finite, single-line and independently bounded before preparing normalized identities. */
function tag(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 1024 &&
    // eslint-disable-next-line no-control-regex -- Preserve exact Python-compatible control-code and whitespace boundaries.
    !/[\r\n\u0000]/u.test(value) &&
    normalizeTagIdentity(value).length > 0
  );
}
/** Read/copy host rows with a combined bound so no caller mutation can alter prepared lookup. */
function readRows(input: unknown): {
  revision: string;
  ranked: readonly TagSuggestion[];
} {
  if (
    !record(input, ['revision', 'bundled', 'customTags', 'censoredTags']) ||
    typeof input.revision !== 'string' ||
    input.revision.length < 1 ||
    input.revision.length > 256 ||
    !Array.isArray(input.bundled) ||
    !Array.isArray(input.customTags) ||
    !Array.isArray(input.censoredTags) ||
    input.bundled.length + input.customTags.length + input.censoredTags.length > 250000 ||
    !input.customTags.every(tag) ||
    !input.censoredTags.every(tag)
  )
    throw new TypeError('Invalid tag catalog');
  const bundled: TagSuggestion[] = [];
  for (const row of input.bundled as readonly unknown[]) {
    if (
      !record(row, ['tag', 'popularity']) ||
      !tag(row.tag) ||
      (row.popularity !== null &&
        (typeof row.popularity !== 'number' ||
          !Number.isSafeInteger(row.popularity) ||
          row.popularity < 0))
    )
      throw new TypeError('Invalid bundled tag metadata');
    bundled.push(
      Object.freeze({
        tag: strip(row.tag).replaceAll('_', ' '),
        popularity: row.popularity,
        sourceLabel: null,
      }),
    );
  }
  bundled.sort(
    (a, b) =>
      (b.popularity ?? 0) - (a.popularity ?? 0) ||
      scalarTextLength(a.tag) - scalarTextLength(b.tag) ||
      compareScalarText(caseFold(a.tag), caseFold(b.tag)),
  );
  const censored = new Set((input.censoredTags as string[]).map(normalizeTagIdentity));
  const seen = new Set<string>(),
    ranked: TagSuggestion[] = [];
  const custom = (input.customTags as string[]).map(
    (value): TagSuggestion =>
      Object.freeze({
        tag: strip(value.replaceAll('_', ' ')).replace(
          new RegExp(whitespace.source + '+', 'gu'),
          ' ',
        ),
        popularity: null,
        sourceLabel: 'custom',
      }),
  );
  for (const row of [...custom, ...bundled]) {
    const key = normalizeTagIdentity(row.tag);
    if (seen.has(key) || censored.has(key)) continue;
    seen.add(key);
    ranked.push(row);
  }
  return { revision: input.revision, ranked: Object.freeze(ranked) };
}
/** Concatenate strings, marking where each one ends. */
function packStrings(values: readonly string[]): {
  readonly text: string;
  readonly ends: Uint32Array;
} {
  const ends = new Uint32Array(values.length);
  let end = 0;
  for (const [index, value] of values.entries()) ends[index] = end += value.length;
  return { text: values.join(''), ends };
}

/** Read the string at `index` of a packed list. */
function packedReader(text: string, ends: Uint32Array): (index: number) => string {
  return (index) => text.slice(index ? requireValue(ends[index - 1], 'catalog') : 0, ends[index]);
}

/** Whether a list sorted by scalar text holds `value`. */
function sortedHas(at: (index: number) => string, count: number, value: string): boolean {
  let lower = 0,
    upper = count;
  while (lower < upper) {
    const middle = (lower + upper) >>> 1;
    if (compareScalarText(at(middle), value) < 0) lower = middle + 1;
    else upper = middle;
  }
  return lower < count && at(lower) === value;
}

/** Validate/copy host data and prepare ranked lookup and lexicon membership once, packed. */
export function packTagCatalog(input: TagCatalogInput): PackedTagCatalog {
  const { revision, ranked } = readRows(input);
  const table = prepareRankedPrefixTable(ranked.map((row) => normalizeTagIdentity(row.tag)));
  const tags = packStrings(ranked.map((row) => row.tag)),
    keys = packStrings(table.keys),
    words = packStrings([...tagLexiconWords(table.keys)].sort(compareScalarText));
  return {
    revision,
    tags: tags.text,
    tagEnds: tags.ends,
    popularity: Float64Array.from(ranked, (row) => row.popularity ?? Number.NaN),
    customCount: ranked.filter((row) => row.sourceLabel === 'custom').length,
    keys: keys.text,
    keyEnds: keys.ends,
    ranks: table.ranks,
    minima: table.minima,
    words: words.text,
    wordEnds: words.ends,
  };
}

/** Accept a packed catalog that crossed a realm boundary only when its parts agree. */
export function readPackedTagCatalog(value: unknown): PackedTagCatalog {
  if (value === null || typeof value !== 'object')
    throw new TypeError('Invalid packed tag catalog');
  const field = (name: keyof PackedTagCatalog): unknown => Reflect.get(value, name);
  const ranks = field('ranks'),
    wordEnds = field('wordEnds'),
    popularity = field('popularity'),
    minima = field('minima'),
    customCount = field('customCount');
  // A structured clone may come from another realm, whose typed array constructors differ.
  const typed = <T extends ArrayBufferView>(item: unknown, kind: string): item is T =>
    ArrayBuffer.isView(item) && Object.prototype.toString.call(item) === `[object ${kind}]`;
  const count = typed<Int32Array>(ranks, 'Int32Array') ? ranks.length : -1;
  const list = (text: unknown, ends: unknown, length: number): boolean =>
    typeof text === 'string' &&
    typed<Uint32Array>(ends, 'Uint32Array') &&
    ends.length === length &&
    (length === 0 ? text.length === 0 : ends[length - 1] === text.length);
  if (
    typeof field('revision') !== 'string' ||
    count < 0 ||
    !list(field('tags'), field('tagEnds'), count) ||
    !list(field('keys'), field('keyEnds'), count) ||
    !typed<Uint32Array>(wordEnds, 'Uint32Array') ||
    !list(field('words'), wordEnds, wordEnds.length) ||
    !typed<Float64Array>(popularity, 'Float64Array') ||
    popularity.length !== count ||
    !typed<Int32Array>(minima, 'Int32Array') ||
    minima.length !== 2 * 2 ** Math.ceil(Math.log2(Math.max(1, count))) ||
    typeof customCount !== 'number' ||
    !Number.isSafeInteger(customCount) ||
    customCount < 0 ||
    customCount > count
  )
    throw new TypeError('Invalid packed tag catalog');
  // Every field the catalog reads was checked above; the object itself crossed a realm boundary.
  return value as PackedTagCatalog;
}

/** Search a packed catalog in place; nothing is rebuilt, so opening one costs no catalog work. */
export function openTagCatalog(packed: PackedTagCatalog): TagCompletionCatalog {
  const tagAt = packedReader(packed.tags, packed.tagEnds),
    wordAt = packedReader(packed.words, packed.wordEnds);
  const suggestions: TagSuggestion[] = [];
  const suggestionAt = (rank: number): TagSuggestion => {
    const popularity = requireValue(packed.popularity[rank], 'catalog');
    return (suggestions[rank] ??= Object.freeze({
      tag: tagAt(rank),
      popularity: Number.isNaN(popularity) ? null : popularity,
      sourceLabel: rank < packed.customCount ? 'custom' : null,
    }));
  };
  const index = new RankedPrefixIndex(
    packed,
    packedReader(packed.keys, packed.keyEnds),
    suggestionAt,
  );
  const memo = new Map<string, readonly TagSuggestion[]>();
  return Object.freeze({
    revision: packed.revision,
    lexicon: tagLexiconOf({
      hasIdentity: (identity) => index.has(identity),
      hasWord: (word) => sortedHas(wordAt, packed.wordEnds.length, word),
    }),
    /** Reuse actual immutable output for normalized prefix/limit identities; the bounded memo retains at most 64 queries. */
    search(prefix: string, limit = 10): readonly TagSuggestion[] {
      if (typeof prefix !== 'string' || !Number.isSafeInteger(limit) || limit < 0 || limit > 50)
        throw new TypeError('Invalid tag lookup');
      const key = normalizeTagPrefix(prefix);
      if (!key || !limit) return empty;
      const memoKey = JSON.stringify([key, limit]),
        cached = memo.get(memoKey);
      if (cached) {
        memo.delete(memoKey);
        memo.set(memoKey, cached);
        return cached;
      }
      const result = index.search(key, limit);
      memo.set(memoKey, result);
      if (memo.size > 64) memo.delete(requireValue(memo.keys().next().value, 'catalog'));
      return result;
    },
  });
}

/** Validate/copy host data, prepare ranked lookup once and return a supported immutable catalog with matching lexicon. */
export function prepareTagCompletionCatalog(input: TagCatalogInput): TagCompletionCatalog {
  return openTagCatalog(packTagCatalog(input));
}
