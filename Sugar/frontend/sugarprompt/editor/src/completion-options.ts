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
/** Actual canonical caret scopes supply decoded completion queries; accepted edits are built only on acceptance. */
import { requireValue } from '../../core/src/required.js';
import type { EditorState } from '@codemirror/state';
import {
  prepareTagReplacement,
  hasTagSeparator,
  tagKeyboardPreview,
} from '../../core/src/completion/text.js';
import {
  featureEnabled,
  findPromptTextCompletions,
  resolveCompletionQuery,
} from '../../services/src/index.js';
import { editorFreshness } from './freshness.js';
import {
  tagCompletionCatalog,
  loraCompletionCatalog,
  sceneTitleCatalog,
  type WordCompletion,
  type PreparedCompletionResult,
  type CompletionEditPreparation,
} from './prompt-completion-model.js';
import { featureProfile } from './features.js';
import { loraCompletionOptions, type ModelSearch } from './lora-completion-options.js';
import { modelCompletionPopupHost } from './model-completion-popup.js';
import {
  completionPosition,
  prepareCompletionScope,
  prepareScopedCompletionEdit,
} from './completion-splice.js';
import { nativeLoraSchedule } from './lora-schedule.js';
import { wildcardCatalog } from './wildcard-catalog.js';
import { wildcardCompletionOptions } from './wildcard-completion-options.js';
import { sceneCompletionOptions } from './scene-completion-options.js';
/** Resolve one admitted decoded caret once, retaining syntax priority and every ranked alternative. */
export function prepareCompletionOptions(
  state: EditorState,
  search?: ModelSearch,
): PreparedCompletionResult | null {
  const scope = prepareCompletionScope(state);
  if (!scope) return null;
  const caret = state.selection.main.head,
    source = scope.target.scope.mapping.text,
    decodedCaret = scope.target.decodedRange.from,
    routed = resolveCompletionQuery(
      scope.target.scope,
      state.facet(featureProfile),
      decodedCaret,
      false,
    );
  if (!routed) return null;
  if (routed.kind === 'lora') {
    const catalog = state.facet(loraCompletionCatalog);
    if (!catalog || !state.facet(modelCompletionPopupHost)) return null;
    return loraCompletionOptions(state, scope, routed.query, caret, catalog, search);
  }
  if (routed.kind === 'wildcard') {
    const catalog = state.facet(wildcardCatalog);
    return catalog ? wildcardCompletionOptions(state, scope, routed.query, caret, catalog) : null;
  }
  if (routed.kind === 'scene') {
    const catalog = state.facet(sceneTitleCatalog);
    return catalog ? sceneCompletionOptions(state, scope, routed.query, caret, catalog) : null;
  }
  const catalog = state.facet(tagCompletionCatalog),
    exactCaret = requireValue(
      scope.target.scope.mapping.decodedToSource[decodedCaret],
      'completion-options',
    ),
    schedule = state.field(nativeLoraSchedule, false)?.scopes.at(exactCaret)?.snapshot,
    triggers =
      schedule?.status === 'ready' &&
      featureEnabled(state.facet(featureProfile), 'lora_trigger_words')
        ? schedule.triggers
        : null;
  if (!catalog && !triggers) return null;
  const result = findPromptTextCompletions(catalog, triggers, source, routed.query),
    from = completionPosition(scope, result.query.replacementRange.from),
    to = completionPosition(scope, result.query.activeTagEnd);
  if (!result.matches.length || from === null || to === null) return null;
  const options: WordCompletion[] = [];
  const hasSeparator = hasTagSeparator(source, result.query);
  const right = source.slice(result.query.replacementRange.to, result.query.activeTagEnd);
  for (const row of result.matches) {
    const word = row.kind === 'tag' ? row.value.tag : row.value.word;
    /** Build the accepted edit only on acceptance; right text the typed prefix already spells is replaced too. */
    const prepareEdit: CompletionEditPreparation = (current, activation) => {
      const prepared = prepareTagReplacement(source, result.query, word, activation === 'keyboard');
      const replacement =
        prepared.right && prepared.right.match.consumesVisiblePrefix(result.query.prefix)
          ? prepared.right.replacement
          : prepared.retainRight;
      return prepareScopedCompletionEdit(
        current,
        requireValue(scope, 'completion-options'),
        replacement.range,
        replacement.text,
        { lexicon: catalog?.lexicon },
      );
    };
    options.push(
      Object.freeze({
        ...(row.kind === 'tag'
          ? { kind: 'tag' as const }
          : { kind: 'trigger' as const, backendValue: row.value.backendValue }),
        label: word,
        detail:
          row.kind === 'trigger'
            ? row.value.display
            : (row.value.sourceLabel ??
              (row.value.popularity === null ? '' : row.value.popularity.toLocaleString('en-US'))),
        freshness: state.field(editorFreshness),
        caret,
        ...tagKeyboardPreview(result.query.prefix, word, right, hasSeparator),
        prepareEdit,
      }),
    );
  }
  return options.length
    ? Object.freeze({
        surface: 'words' as const,
        from,
        to: caret,
        query: Object.freeze({
          scope: scope.target.scope,
          kind: 'tag',
          from,
          contentFrom: from,
          hasSeparator,
          to,
        }),
        options: Object.freeze(options),
      })
    : null;
}
