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
/** Refine only the current query and its prepared word rows. Model galleries can contain the entire catalog. */
import type { EditorState } from '@codemirror/state';
import {
  caseFold,
  completionSuffix,
  loraCompletionSuffix,
  normalizeTagIdentity,
  normalizeTagPrefix,
  strip,
  mapVisibleSource,
} from '../../core/src/index.js';
import { tagKeyboardPreview } from '../../core/src/completion/text.js';
import { wildcardSuffix } from '../../core/src/completion/wildcard-query.js';
import type { CompletionSession } from './completion-session.js';
import type { PreparedCompletion, WordCompletion } from './prompt-completion-model.js';

/** Bound input work independently of prompt length. Encoded values require the canonical decoder. */
export function literalPrefix(state: EditorState, session: CompletionSession): string | null {
  const { contentFrom, scope, kind } = session.query;
  if (session.caret - contentFrom > 4096) return null;
  const text = state.doc.sliceString(contentFrom, session.caret);
  // An edit touching CSV quoting can change the decoded cell boundary. Wait for the canonical decoder.
  if (scope.container.location.kind === 'csv' && /[",\n]/u.test(text)) return null;
  if (kind === 'tag' && text.includes('\\')) return mapVisibleSource(text).text;
  return text;
}

/** Keep substring matches for wildcard search, including CSV columns. Tags and triggers use prefix lookup. */
function compatible(row: WordCompletion, key: string, end: boolean): boolean {
  switch (row.kind) {
    case 'wildcard': {
      const label = caseFold(row.label);
      return key.startsWith('csv:')
        ? label.startsWith('csv:') && label.includes(key.slice(4))
        : label.includes(key);
    }
    case 'scene': {
      const label = caseFold(strip(row.label));
      return label.startsWith(key) && label !== key;
    }
    case 'trigger':
    case 'tag': {
      const label = normalizeTagIdentity(row.label);
      return label.startsWith(key) && (!end || label !== key);
    }
  }
}

/** Reuse the last ranked batch across repeated edits so backspace can restore provisional rows. */
export function refineCompletion(
  state: EditorState,
  session: CompletionSession,
): CompletionSession | null {
  const prefix = literalPrefix(state, session);
  if (prefix === null) return session;
  const pool = session.ranked;
  if (pool.surface === 'models') return /[:>\n]/u.test(prefix) ? null : session;
  if (
    /[\n]/u.test(prefix) ||
    (session.query.kind === 'tag' && (prefix.length < 2 || /[,{}<>]/u.test(prefix))) ||
    (session.query.kind === 'wildcard' && /[{}]/u.test(prefix))
  )
    return null;
  const key =
    session.query.kind === 'tag'
      ? normalizeTagPrefix(prefix)
      : caseFold(session.query.kind === 'scene' ? strip(prefix) : prefix);
  const options = pool.options.filter((row) => {
    if (
      row.kind === 'trigger' &&
      !caseFold(row.label.replaceAll('_', ' ')).startsWith(caseFold(prefix.replaceAll('_', ' ')))
    )
      return false;
    return compatible(row, key, session.caret === session.query.to);
  });
  if (!options.length) return null;
  if (
    options.length === session.result.options.length &&
    options.every((row, index) => row === session.result.options[index])
  )
    return session;
  const previous = session.result.options[session.selected];
  const selected = Math.max(
    0,
    options.findIndex((row) => row === previous),
  );
  return { ...session, result: { ...pool, options }, selected, presentation: Symbol() };
}

/** Preview only the selected row. Its original edit and freshness remain untouched until publication. */
export function pendingGhost(
  state: EditorState,
  session: CompletionSession,
  row: PreparedCompletion,
): Pick<PreparedCompletion, 'ghost' | 'afterRight'> {
  const prefix = literalPrefix(state, session);
  if (prefix === null) return { ghost: '' };
  const { caret, query } = session;
  switch (row.kind) {
    case 'lora':
      return {
        ghost: caret === query.to ? loraCompletionSuffix(prefix, row.label, row.detail) : '',
      };
    case 'scene':
      return { ghost: completionSuffix(row.label, prefix) };
    case 'wildcard':
      return {
        ghost: wildcardSuffix(
          prefix,
          row.label,
          state.doc.sliceString(query.to, query.to + 1) !== '}',
        ),
      };
    case 'trigger':
    case 'tag':
      if (query.to - caret > 4096) return { ghost: '' };
      return tagKeyboardPreview(
        prefix,
        row.label,
        state.doc.sliceString(caret, query.to),
        query.hasSeparator ?? false,
      );
  }
}
