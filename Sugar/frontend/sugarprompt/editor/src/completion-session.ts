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
/** One CodeMirror state field owns active prompt suggestions and their selected index, independently of viewport DOM. */
import type { LoraSuggestion } from '../../services/src/index.js';
import { refineCompletion } from './completion-refinement.js';
import { requireValue } from '../../core/src/required.js';
import { StateEffect, StateField, type EditorState, type Transaction } from '@codemirror/state';
import { editorFreshness, type EditorFreshness } from './freshness.js';
import type {
  CompletionQuery,
  PreparedCompletion,
  PreparedCompletionResult,
  CompletionActivation,
} from './prompt-completion-model.js';

/** Native session identity binds derived geometry, media and accessible option IDs to immutable prepared candidates. */
export interface CompletionSession {
  readonly id: string;
  readonly ranked: PreparedCompletionResult;
  readonly result: PreparedCompletionResult;
  readonly selected: number;
  readonly phase: 'ready' | 'refreshing';
  readonly query: CompletionQuery;
  readonly freshness: EditorFreshness;
  readonly caret: number;
  readonly acceptance: {
    readonly identity: string;
    readonly activation: CompletionActivation;
  } | null;
  readonly presentation: symbol;
}
/** One authoritative native owner stores the visible session and whether its row was chosen explicitly. */
interface CompletionState {
  readonly session: CompletionSession | null;
  readonly selectedExplicitly: boolean;
}
let nextIdentity = 0;
/** Provisional gallery rows have no edit authority until a decoded scope confirms them. */
export const previewModels = StateEffect.define<{
  readonly session: CompletionSession;
  readonly rows: readonly LoraSuggestion[];
}>();
function previewGallery(
  session: CompletionSession,
  rows: readonly LoraSuggestion[],
  explicit: boolean,
): CompletionSession | null {
  if (session.result.surface !== 'models' || session.phase !== 'refreshing' || session.acceptance)
    return session;
  if (!rows.length) return null;
  const chosen = explicit
    ? session.result.options[session.selected]?.item.model.backendValue
    : null;
  const selected = chosen ? rows.findIndex((row) => row.item.model.backendValue === chosen) : -1;
  const options = rows.map((row) => ({
    kind: 'lora' as const,
    label: row.display,
    detail: row.scheduleName,
    item: row.item,
    freshness: session.freshness,
    caret: session.caret,
    ghost: '',
    prepareEdit: () => null,
  }));
  return {
    ...session,
    result: { ...session.result, options },
    selected: Math.max(0, selected),
    presentation: Symbol(),
  };
}
/** Publish prepared source-current candidates or explicitly dismiss; no source parsing occurs in the field. */
export const installCompletion = StateEffect.define<PreparedCompletionResult | null>();
/** Selection intent is bound to the currently installed candidates and never owns the editable caret. */
export const selectCompletion = StateEffect.define<{
  readonly result: PreparedCompletionResult;
  readonly index: number;
}>();
/** Retain one explicit acceptance intent while current source semantics are still being prepared. */
export const requestCompletionAcceptance = StateEffect.define<{
  readonly result: PreparedCompletionResult;
  readonly index: number;
  readonly activation: CompletionActivation;
}>();
/** Validate source, context, caret and permission before either publication or reuse of prepared candidates. */
function current(state: EditorState, result: PreparedCompletionResult): boolean {
  const option = result.options[0];
  return (
    !!option &&
    !state.readOnly &&
    state.selection.main.empty &&
    option.freshness === state.field(editorFreshness) &&
    option.caret === state.selection.main.head
  );
}
/** Candidate identity follows the exact installed model, including distinct formats with the same prompt name. */
export function completionIdentity(option: PreparedCompletion): string {
  return option.kind === 'tag'
    ? `tag:${option.label}`
    : option.kind === 'trigger'
      ? `trigger:${option.backendValue}:${option.label}`
      : option.kind === 'wildcard'
        ? `wildcard:${option.label}`
        : option.kind === 'scene'
          ? `scene:${option.label}`
          : `lora:${option.item.model.backendValue}`;
}
/** Retain prepared rows provisionally for one native content edit; prepared query publication owns semantic compatibility. */
function followInput(
  session: CompletionSession,
  transaction: Transaction,
): CompletionSession | null {
  const state = transaction.state,
    freshness = state.field(editorFreshness);
  if (
    state.readOnly ||
    !state.selection.main.empty ||
    freshness.context !== session.freshness.context ||
    !transaction.docChanged ||
    (!transaction.isUserEvent('input.type') && !transaction.isUserEvent('delete')) ||
    transaction.isUserEvent('input.type.compose')
  )
    return null;
  let count = 0,
    inside = true;
  transaction.changes.iterChangedRanges((from, to) => {
    count++;
    if (from < session.query.contentFrom || to > session.query.to) inside = false;
  });
  const caret = transaction.changes.mapPos(session.caret, 1),
    end = transaction.changes.mapPos(session.query.to, 1);
  if (
    count !== 1 ||
    !inside ||
    state.selection.main.head !== caret ||
    caret < session.query.contentFrom ||
    caret > end
  )
    return null;
  return refineCompletion(state, {
    ...session,
    phase: 'refreshing',
    freshness,
    caret,
    acceptance: null,
    query: { ...session.query, to: end },
  });
}
/** Compatible source refinement preserves the visible row; ready metadata publication follows ranking unless selection was explicit. */
function publish(
  session: CompletionSession | null,
  result: PreparedCompletionResult,
  transaction: Transaction,
  selectedExplicitly: boolean,
): CompletionState {
  const state = transaction.state;
  const compatible =
    session &&
    session.query.kind === result.query.kind &&
    (session.query.scope === result.query.scope ||
      (session.query.scope.container.location.kind === 'prompt' &&
        result.query.scope.container.location.kind === 'prompt')) &&
    session.query.from === result.query.from &&
    session.query.contentFrom === result.query.contentFrom;
  const previous =
    compatible && (selectedExplicitly || session.phase === 'refreshing')
      ? session.result.options[session.selected]
      : null;
  const selected = previous
    ? result.options.findIndex(
        (option) => completionIdentity(option) === completionIdentity(previous),
      )
    : -1;
  const samePresentation =
    compatible &&
    session.result.options.length === result.options.length &&
    result.options.every((option, index) => {
      const previous = requireValue(session.result.options[index], 'completion-session');
      return (
        option.kind === previous.kind &&
        option.label === previous.label &&
        option.detail === previous.detail &&
        (option.kind !== 'lora' || (previous.kind === 'lora' && option.item === previous.item))
      );
    });
  return {
    session: {
      id: compatible ? session.id : `sp-completions-${++nextIdentity}`,
      result,
      ranked: result,
      selected: Math.max(0, selected),
      phase: 'ready',
      query: result.query,
      freshness: state.field(editorFreshness),
      caret: state.selection.main.head,
      acceptance: null,
      presentation: samePresentation ? session.presentation : Symbol(),
    },
    selectedExplicitly: !!compatible && selectedExplicitly && selected >= 0,
  };
}
/** Native state retains rows across bounded input and retires on unrelated source/context/caret changes. */
const completionState = StateField.define<CompletionState>({
  /** Baselines begin without an active suggestion session. */
  create() {
    return { session: null, selectedExplicitly: false };
  },
  /** Apply only source-current publication and bounded, same-session selection intent. */
  update(previous, transaction) {
    let session = previous.session;
    let selectedExplicitly = previous.selectedExplicitly;
    if (
      session &&
      (session.freshness !== transaction.state.field(editorFreshness) ||
        session.caret !== transaction.state.selection.main.head ||
        !transaction.state.selection.main.empty ||
        transaction.state.readOnly)
    ) {
      const chosen = session.result.options[session.selected];
      session = followInput(session, transaction);
      if (session && session.result.options[session.selected] !== chosen)
        selectedExplicitly = false;
    }
    if (!session) selectedExplicitly = false;
    for (const effect of transaction.effects) {
      if (effect.is(previewModels) && session === effect.value.session) {
        const before = session.result.options[session.selected];
        session = previewGallery(session, effect.value.rows, selectedExplicitly);
        const after = session?.result.options[session.selected];
        if (!before || !after || completionIdentity(before) !== completionIdentity(after))
          selectedExplicitly = false;
      } else if (effect.is(installCompletion)) {
        const result = effect.value;
        if (!result) {
          session = null;
          selectedExplicitly = false;
        } else if (current(transaction.state, result)) {
          const published = publish(session, result, transaction, selectedExplicitly);
          session = published.session;
          selectedExplicitly = published.selectedExplicitly;
        }
      } else if (effect.is(selectCompletion) && session && effect.value.result === session.result) {
        const index = effect.value.index;
        if (Number.isSafeInteger(index) && index >= 0 && index < session.result.options.length) {
          selectedExplicitly = true;
          if (index !== session.selected || session.acceptance !== null)
            session = { ...session, selected: index, acceptance: null };
        }
      } else if (
        effect.is(requestCompletionAcceptance) &&
        session?.phase === 'refreshing' &&
        effect.value.result === session.result
      ) {
        const option = Number.isSafeInteger(effect.value.index)
          ? session.result.options[effect.value.index]
          : undefined;
        if (option) {
          selectedExplicitly = true;
          session = {
            ...session,
            selected: effect.value.index,
            acceptance: {
              identity: completionIdentity(option),
              activation: effect.value.activation,
            },
          };
        }
      }
    }
    return session === previous.session && selectedExplicitly === previous.selectedExplicitly
      ? previous
      : { session, selectedExplicitly };
  },
});
/** The public native session observation preserves the exact visible object while its owner advances private transaction evidence. */
export const completionSession = StateField.define<CompletionSession | null>({
  /** Observe the initial authoritative session supplied by the same extension provision. */
  create: (state) => state.field(completionState).session,
  /** Observe the authoritative owner without reproducing publication or selection rules. */
  update: (_previous, transaction) => transaction.state.field(completionState).session,
  /** Include the one authority whenever a consumer mounts the visible session observation. */
  provide: () => completionState,
});
/** Read the sole selected native suggestion; painting and acceptance never maintain a parallel selected row. */
export function selectedCompletion(state: EditorState): PreparedCompletion | null {
  const session = state.field(completionSession);
  return session?.result.options[session.selected] ?? null;
}
