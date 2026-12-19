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
/** One native completion lifetime prepares cached prompt semantics and routes keys through CodeMirror state. */
import { Transaction } from '@codemirror/state';
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';
import { editorFreshness, type EditorFreshness } from './freshness.js';
import { semanticStructures } from './structure.js';
import { nativeInputSettlement } from './input-settlement.js';
import {
  completionSession,
  installCompletion,
  previewModels,
  selectedCompletion,
  completionIdentity,
} from './completion-session.js';
import { literalPrefix } from './completion-refinement.js';
import type { ModelSearch } from './lora-completion-options.js';
import { prepareCompletionOptions } from './completion-options.js';
import { acceptCompletionOption } from './prompt-completion-acceptance.js';
import { loraPresentation } from './lora-presentation.js';
import { loraSchedulingHost, nativeLoraSchedule } from './lora-schedule.js';
import { type LoraSuggestion, featureEnabled } from '../../services/src/index.js';
import { featureProfile } from './features.js';
import { wildcardCatalog } from './wildcard-catalog.js';
import {
  loraCompletionCatalog,
  sceneTitleCatalog,
  tagCompletionCatalog,
} from './prompt-completion-model.js';
/** Physical input and semantic readiness share one finite coalesced preparation, with no retained text buffer. */
export class CompletionPreparation {
  private watchingModels = false;
  private pending: {
    readonly freshness: EditorFreshness;
    readonly caret: number;
    readonly modelOnly?: boolean;
    searching?: boolean;
    query?: string;
    previewed?: boolean;
    rows?: readonly LoraSuggestion[];
  } | null = null;
  private queued = false;
  private disposed = false;
  private readonly view: EditorView;
  /** Mount inactive; baseline restoration never invents a user completion request. */
  constructor(view: EditorView) {
    this.view = view;
  }
  /** Retire superseded work and refresh focused queries after native input or specialized catalog publication through the existing semantic owner. */
  update(update: ViewUpdate): void {
    if (update.docChanged || update.selectionSet) this.watchingModels = false;
    if (
      this.pending &&
      (this.pending.freshness !== update.state.field(editorFreshness) ||
        this.pending.caret !== update.state.selection.main.head ||
        !update.state.selection.main.empty)
    )
      this.pending = null;
    if (update.focusChanged && !this.view.hasFocus) this.blur();
    if (
      update.docChanged &&
      update.transactions.some(
        (transaction) =>
          (transaction.isUserEvent('input') || transaction.isUserEvent('delete')) &&
          !transaction.isUserEvent('input.exact') &&
          !transaction.isUserEvent('input.complete'),
      )
    )
      this.pending = {
        freshness: update.state.field(editorFreshness),
        caret: update.state.selection.main.head,
      };
    if (
      (update.state.facet(loraCompletionCatalog) !==
        update.startState.facet(loraCompletionCatalog) ||
        update.state.facet(wildcardCatalog) !== update.startState.facet(wildcardCatalog) ||
        update.state.facet(sceneTitleCatalog) !== update.startState.facet(sceneTitleCatalog) ||
        update.state.facet(tagCompletionCatalog) !==
          update.startState.facet(tagCompletionCatalog)) &&
      this.view.hasFocus &&
      !update.state.readOnly &&
      update.state.selection.main.empty
    )
      this.pending = {
        freshness: update.state.field(editorFreshness),
        caret: update.state.selection.main.head,
      };
    if (
      update.state.field(nativeLoraSchedule) !== update.startState.field(nativeLoraSchedule) &&
      update.state.field(completionSession) &&
      this.view.hasFocus
    )
      this.pending = {
        freshness: update.state.field(editorFreshness),
        caret: update.state.selection.main.head,
      };
    this.queue();
  }
  /** Keep an open picker current or reopen the model query after an explicit filter action. */
  refreshModels(requested: boolean): void {
    if (
      !this.view.hasFocus ||
      (!requested &&
        !this.watchingModels &&
        this.view.state.field(completionSession)?.result.surface !== 'models')
    )
      return;
    this.pending = {
      freshness: this.view.state.field(editorFreshness),
      caret: this.view.state.selection.main.head,
      ...(requested ? { modelOnly: true } : {}),
    };
    this.queue();
  }
  /** Native blur retires pending intent even when an intervening state update suppresses CM's deferred focus notification; refocus and teardown fence dismissal. */
  blur(): void {
    this.watchingModels = false;
    this.pending = null;
    queueMicrotask(() => {
      if (!this.disposed && !this.view.hasFocus) dismissCompletion(this.view);
    });
  }
  /** Destroyed views cannot publish queued options or retain a preparation epoch. */
  destroy(): void {
    this.disposed = true;
    this.pending = null;
  }
  /** Native preedit suppresses both current suggestions and retained preparation. */
  compositionStart(): void {
    this.pending = null;
    dismissCompletion(this.view);
  }
  /** Follow the existing native key/composition settlement before observing cached semantics. */
  resume(): void {
    this.queue();
  }
  /** Explicit dismissal/navigation retires preparation even before a tooltip has been published. */
  cancel(): void {
    this.pending = null;
    this.watchingModels = false;
  }
  /** Semantic preparation and physical key release converge on one microtask, never parsing during input/paint. */
  private queue(): void {
    if (this.disposed || this.queued || !this.pending) return;
    this.queued = true;
    this.view.requestMeasure({
      key: this,
      /** Native measurement flushes accepted DOM input before any asynchronous session publication. */
      read: () => !this.disposed,
      /** Candidate preparation follows native settlement outside measurement and paint. */
      write: (live) =>
        queueMicrotask(() => {
          this.queued = false;
          if (live && !this.disposed) this.prepare();
        }),
    });
  }
  /** Resolve the already prepared source slot and reject reentrant source/context replacement before publication. */
  private prepare(): void {
    const pending = this.pending,
      state = this.view.state;
    if (!pending) return;
    if (
      pending.freshness !== state.field(editorFreshness) ||
      pending.caret !== state.selection.main.head ||
      !state.selection.main.empty ||
      state.readOnly ||
      !this.view.hasFocus
    ) {
      this.pending = null;
      return;
    }
    if (this.view.compositionStarted || this.view.composing || pending.searching) return;
    const search: ModelSearch = (catalog, query) => {
      this.watchingModels = true;
      if (pending.query === query && pending.rows) return pending.rows;
      if (!catalog.searchAsync) return catalog.search(query);
      pending.searching = true;
      const current = () => this.pending === pending;
      void catalog.searchAsync(query, current).then((rows) => {
        if (!current()) return;
        pending.searching = false;
        pending.query = query;
        pending.rows = rows;
        this.queue();
      });
      return undefined;
    };
    // A literal edit inside an open gallery can be ranked while native input settles.
    // Only the decoded query below may publish an edit, and only identical text reuses the ranking.
    if (
      state.facet(nativeInputSettlement).hasHeldKey(this.view) ||
      !state.field(semanticStructures).native
    ) {
      const session = state.field(completionSession),
        catalog = state.facet(loraCompletionCatalog);
      if (
        !pending.previewed &&
        session?.phase === 'refreshing' &&
        session.result.surface === 'models' &&
        catalog?.searchAsync
      ) {
        const prefix = literalPrefix(state, session);
        if (prefix === null) return;
        const rows = search(catalog, prefix);
        if (rows) {
          pending.previewed = true;
          this.view.dispatch({
            effects: previewModels.of({ session, rows }),
            annotations: Transaction.addToHistory.of(false),
          });
        }
      }
      return;
    }
    this.watchingModels = false;
    const result = prepareCompletionOptions(state, search);
    if (pending.searching) return;
    if (pending.modelOnly && result?.surface !== 'models') {
      this.pending = null;
      return;
    }
    const resourceStatus = state.field(loraPresentation).snapshot.status,
      host = state.facet(loraSchedulingHost);
    if (
      !result &&
      !this.watchingModels &&
      featureEnabled(state.facet(featureProfile), 'lora_trigger_words') &&
      host.context?.supported &&
      host.context.catalogRevision === host.catalogRevision &&
      (!state.field(nativeLoraSchedule) ||
        resourceStatus === 'idle' ||
        resourceStatus === 'loading')
    )
      return;
    const previous = state.field(completionSession);
    const request = previous?.acceptance;
    if (this.pending !== pending || this.view.state.field(editorFreshness) !== pending.freshness)
      return;
    this.pending = null;
    this.view.dispatch({
      effects: installCompletion.of(result),
      annotations: Transaction.addToHistory.of(false),
    });
    const current = this.view.state.field(completionSession);
    const selected = selectedCompletion(this.view.state);
    if (
      request &&
      current &&
      previous?.id === current.id &&
      selected &&
      completionIdentity(selected) === request.identity
    )
      acceptCompletionOption(this.view, current.result, current.selected, request.activation);
  }
}
/** Dismiss only the native suggestion session; inactive keys fall through to ordinary editing. */
export function dismissCompletion(view: EditorView): boolean {
  view.plugin(completionPreparation)?.cancel();
  if (!view.state.field(completionSession)) return false;
  view.dispatch({
    effects: installCompletion.of(null),
    annotations: Transaction.addToHistory.of(false),
  });
  return true;
}
/** The supported state-field/tooltip extension owns one prompt completion session and native key conventions. */
export const completionPreparation = ViewPlugin.fromClass(CompletionPreparation, {
  eventObservers: {
    /** Actual content focus loss cannot retain suggestions or a queued acceptance request. */
    blur() {
      this.blur();
    },
    /** Preedit stays wholly native and excludes semantic acceptance. */
    compositionstart() {
      this.compositionStart();
    },
    /** Committed input follows CodeMirror's native composition flush. */
    compositionend() {
      queueMicrotask(() => queueMicrotask(() => this.resume()));
    },
    /** Physical key release lets prepared source queries proceed. */
    keyup() {
      this.resume();
    },
  },
});
