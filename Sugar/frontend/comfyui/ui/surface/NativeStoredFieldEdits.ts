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
/** Record what the user changes in Comfy's own fields of a card as undo steps of the workflow. */
import { captureComfyGraphEdit } from '../graph/ComfyGraphHistory.js';
import { comfyNodeGraph } from '../graph/ComfyNodeGraph.js';
import { comfyNodeWidgets } from '../graph/ComfyNodeWidgets.js';
import { currentComfyWidgetValue } from '../graph/ComfyWidgetValue.js';
import type { ComfyRecordedChanges } from '../core/ComfyRecordedChanges.js';
import type { ComfyNode } from '../types/graph.js';

/** The events with which Comfy's fields commit a value, once their own handlers have run. */
const COMMITS = ['input', 'change', 'click', 'keydown', 'keyup', 'focusout'] as const;

/**
 * Follow the fields of one mounted card.
 *
 * A Comfy that keeps field values in a store draws a card's fields from there and writes them
 * without a word to the graph: a typed number stays out of the undo history until the next mouse
 * click, and is lost by closing the workflow before it. The card therefore looks at its nodes'
 * values after each user event that can commit one, and records a change as one step. A drag
 * commits many values and ends in one click or change event, so it is one step too. Comfy records
 * some edits itself, such as a dropdown's; the card remembers the values of each recorded step and
 * adds none for them.
 */
export class NativeStoredFieldEdits {
  readonly #target: HTMLElement;
  readonly #nodes: readonly ComfyNode[];
  readonly #applies: () => boolean;
  readonly #unfollow: () => void;
  /** The values of the fields when the workflow was last recorded. */
  #recorded: readonly (readonly unknown[])[];

  /** Follow a card whose Comfy draws fields from its store for as long as `applies` holds. */
  constructor(
    target: HTMLElement,
    nodes: readonly ComfyNode[],
    applies: () => boolean,
    changes: ComfyRecordedChanges | null,
  ) {
    this.#target = target;
    this.#nodes = nodes;
    this.#applies = applies;
    this.#recorded = nodes.map(fieldValues);
    this.#unfollow = changes?.subscribe(this.#remember) ?? (() => undefined);
    for (const type of COMMITS) target.addEventListener(type, this.#settle);
  }

  /** Stop following the card. */
  dispose(): void {
    this.#unfollow();
    for (const type of COMMITS) this.#target.removeEventListener(type, this.#settle);
  }

  /** Take the current values as recorded. */
  readonly #remember = (): void => {
    if (this.#applies()) this.#recorded = this.#nodes.map(fieldValues);
  };

  /** Record the values the event committed; the field has already written them. */
  readonly #settle = (event: Event): void => {
    if (recordsItself(event) || !this.#applies()) return;
    const before = this.#recorded;
    this.#recorded = this.#nodes.map(fieldValues);
    const edited = this.#nodes.find(
      (_node, index) => !sameValues(before[index] ?? [], this.#recorded[index] ?? []),
    );
    if (edited) captureComfyGraphEdit(comfyNodeGraph(edited))(() => undefined);
  };
}

/** Whether the event belongs to a prompt editor, which records its own edits, or to a running drag. */
function recordsItself(event: Event): boolean {
  const { target } = event;
  if (!(target instanceof Element)) return true;
  if (target.closest('[data-sc-prompt-editor]')) return true;
  if (event.type !== 'input') return false;
  return !(
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && target.type !== 'range')
  );
}

/** Read the current value of every field of a node. */
function fieldValues(node: ComfyNode): readonly unknown[] {
  return (comfyNodeWidgets(node) ?? []).map((widget) => currentComfyWidgetValue(widget));
}

/** Whether two readings of a node's fields hold the same values. */
function sameValues(before: readonly unknown[], after: readonly unknown[]): boolean {
  return (
    before.length === after.length && before.every((value, index) => Object.is(value, after[index]))
  );
}
