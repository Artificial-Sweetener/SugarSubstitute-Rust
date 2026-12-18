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
/** Actual decoded LoRA queries produce canonical encoded native completion alternatives. */
import type { EditorState } from '@codemirror/state';
import { loraCompletionSuffix, loraReplacement, type LoraQuery } from '../../core/src/index.js';
import type { LoraCompletionCatalog, LoraSuggestion } from '../../services/src/index.js';
import { editorFreshness } from './freshness.js';
import type {
  ModelCompletion,
  PreparedCompletionResult,
  PreparedCompletionScope,
} from './prompt-completion-model.js';
import { completionPosition, prepareScopedCompletionEdit } from './completion-splice.js';

/** A pending background query returns undefined until the editor can present it. */
export type ModelSearch = (
  catalog: LoraCompletionCatalog,
  query: string,
) => readonly LoraSuggestion[] | undefined;

/** Retain ranked canonical model identities; every decoded endpoint must have a genuine native map. */
export function loraCompletionOptions(
  state: EditorState,
  scope: PreparedCompletionScope,
  query: LoraQuery,
  caret: number,
  catalog: LoraCompletionCatalog,
  search: ModelSearch = (source, text) => source.search(text),
): PreparedCompletionResult | null {
  const rows = search(catalog, query.queryText);
  if (!rows) return null;
  const source = scope.target.scope.mapping.text,
    from = completionPosition(scope, query.replacementRange.from),
    contentFrom = completionPosition(scope, query.nameRange.from),
    to = completionPosition(scope, query.nameFieldRange.to);
  if (!rows.length || from === null || contentFrom === null || to === null) return null;
  const options: ModelCompletion[] = [];
  for (const row of rows) {
    const replacement = loraReplacement(source, query, row.scheduleName);
    options.push(
      Object.freeze({
        label: row.display,
        detail: row.scheduleName,
        kind: 'lora' as const,
        item: row.item,
        freshness: state.field(editorFreshness),
        caret,
        // The rest of a name is previewed only where typing would continue it: at the name's end.
        ghost:
          caret === to ? loraCompletionSuffix(query.queryText, row.display, row.scheduleName) : '',
        prepareEdit: (current: EditorState) =>
          prepareScopedCompletionEdit(current, scope, replacement.range, replacement.text),
      }),
    );
  }
  return options.length
    ? Object.freeze({
        surface: 'models' as const,
        from,
        to: caret,
        query: Object.freeze({
          scope: scope.target.scope,
          kind: 'lora',
          from,
          contentFrom,
          to,
        }),
        options: Object.freeze(options),
      })
    : null;
}
