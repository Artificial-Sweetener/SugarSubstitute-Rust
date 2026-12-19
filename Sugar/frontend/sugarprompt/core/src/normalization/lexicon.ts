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
/** Immutable exact-tag membership is prepared once and consumes the pinned Unicode identity rules. */
import { caseFold, strip, whitespace } from '../prompt/text.js';
import type { TagLexicon } from './contracts.js';

/** This fixed expression has no caller-owned state; String.replace resets its global cursor on every call. */
const identityWhitespace = new RegExp(whitespace.source + '+', 'gu');

/** A word of a tag, cut like spellcheck candidates: Latin letters and apostrophes. */
const tagWords = /[a-z][a-z']*/gu;

/** Normalize dataset tag identity: underscores/spaces, Unicode whitespace and case folding. */
export function normalizeTagIdentity(text: string): string {
  return strip(caseFold(text.replaceAll('_', ' '))).replace(identityWhitespace, ' ');
}

/** Preserve a trailing word boundary while a user is still extending a multiword tag. */
export function normalizeTagPrefix(text: string): string {
  const key = normalizeTagIdentity(text);
  const last = text.at(-1);
  return key && last && (last === '_' || whitespace.test(last)) ? key + ' ' : key;
}

/** Prepared membership a lexicon answers from: nonempty normalized identities and their words. */
export interface TagLexiconMembership {
  hasIdentity(identity: string): boolean;
  hasWord(word: string): boolean;
}

/** The words of normalized identities, cut the way spellcheck cuts prompt text. */
export function tagLexiconWords(identities: Iterable<string>): Set<string> {
  const words = new Set<string>();
  for (const identity of identities)
    for (const word of identity.matchAll(tagWords)) words.add(word[0]);
  return words;
}

/** Answer exact-tag and word questions from prepared membership; empty tags never match. */
export function tagLexiconOf(membership: TagLexiconMembership): TagLexicon {
  return Object.freeze({
    /** Inspect one normalized exact identity without traversing the catalog. */
    contains(text: string): boolean {
      const identity = normalizeTagIdentity(text);
      return identity !== '' && membership.hasIdentity(identity);
    },
    containsWord(word: string): boolean {
      return membership.hasWord(caseFold(word));
    },
  });
}

/** Capture prepared tags without retaining caller-owned mutable data; empty tags never match. */
export function prepareTagLexicon(tags: readonly string[]): TagLexicon {
  const identities = new Set(tags.map(normalizeTagIdentity));
  // A tag's every word is a known word, so spellcheck accepts the words of known tags.
  const words = tagLexiconWords(identities);
  return tagLexiconOf({
    hasIdentity: (identity) => identities.has(identity),
    hasWord: (word) => words.has(word),
  });
}
