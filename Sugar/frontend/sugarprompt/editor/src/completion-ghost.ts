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
/** Ghost projection reads the selected native completion's prepared text; it never participates in source, selection or history. */
import { pendingGhost } from './completion-refinement.js';
import { completionSession, selectedCompletion } from './completion-session.js';
import {
  Decoration,
  ViewPlugin,
  WidgetType,
  EditorView,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { featureEnabled } from '../../services/src/index.js';
import { featureProfile } from './features.js';
import { editorFreshness } from './freshness.js';

/** Prepared literal ghost text is noneditable, noninteractive and excluded from assistive/source text. */
class CompletionGhost extends WidgetType {
  private readonly text: string;
  /** Capture immutable prepared display text for one selected option. */
  constructor(text: string) {
    super();
    this.text = text;
  }
  /** Reuse the actual DOM widget while the selected completion produces the same suffix. */
  override eq(other: CompletionGhost): boolean {
    return this.text === other.text;
  }
  /** Safe text content preserves literal host metadata without HTML parsing. */
  override toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-tag-ghost';
    span.setAttribute('aria-hidden', 'true');
    span.append(document.createTextNode(this.text));
    return span;
  }
  /**
   * Retext the mounted ghost in place: inserting or removing elements makes the page's
   * document-wide :has() rules restyle the whole document in Chromium.
   */
  override updateDOM(dom: HTMLElement): boolean {
    const text = dom.firstChild;
    if (!(text instanceof Text) || dom.childNodes.length !== 1) return false;
    text.data = this.text;
    return true;
  }
  /** Pointer events remain on native editable text. */
  override ignoreEvent(): boolean {
    return true;
  }
}

/** Only derived decorations are retained; CodeMirror remains the selected-row and editable-caret owner. */
class GhostProjection {
  decorations: DecorationSet = Decoration.none;
  private readonly view: EditorView;
  /** Initialize from already prepared native completion metadata. */
  constructor(view: EditorView) {
    this.view = view;
    this.refresh();
  }
  /** Source/context/selection/permission changes recompute a bounded projection from one selected row. */
  update(_update: ViewUpdate): void {
    this.refresh();
  }
  /** Composition/focus observations suppress ghost rendering without inspecting or preparing source. */
  refresh(): void {
    const state = this.view.state,
      prepared = selectedCompletion(state),
      caret = state.selection.main.head;
    const visible =
      state.selection.main.empty &&
      !state.readOnly &&
      this.view.hasFocus &&
      !this.view.compositionStarted &&
      !this.view.composing &&
      featureEnabled(state.facet(featureProfile), 'autocomplete_ghost_text');
    const session = state.field(completionSession);
    if (!visible || !prepared || !session) {
      this.decorations = Decoration.none;
      return;
    }
    const preview =
      session.phase === 'refreshing'
        ? pendingGhost(state, session, prepared)
        : prepared.freshness === state.field(editorFreshness) && prepared.caret === caret
          ? prepared
          : null;
    const widgets = [];
    if (preview?.ghost)
      widgets.push(
        Decoration.widget({ widget: new CompletionGhost(preview.ghost), side: 1 }).range(caret),
      );
    if (preview?.afterRight)
      widgets.push(
        Decoration.widget({ widget: new CompletionGhost(preview.afterRight), side: 1 }).range(
          session.query.to,
        ),
      );
    this.decorations = widgets.length ? Decoration.set(widgets) : Decoration.none;
  }
}

/** Native widget projection owns neither session selection nor logical editable content. */
export const completionGhostProjection = [
  ViewPlugin.fromClass(GhostProjection, {
    decorations: (value) => value.decorations,
  }),
  EditorView.baseTheme({
    '.cm-tag-ghost': {
      color: '#758098',
      opacity: '0.7',
      pointerEvents: 'none',
      userSelect: 'none',
    },
    '.cm-tooltip-autocomplete': { maxWidth: 'min(32rem, 95vw)' },
  }),
];
