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
/** Synchronize committed editor source with the original Comfy widget and its graph transaction. */
import { comfyNodeGraph } from '../graph/ComfyNodeGraph.js';
import {
  assignComfyWidgetValue,
  currentComfyWidgetText,
  currentComfyWidgetValue,
} from '../graph/ComfyWidgetValue.js';
import { captureComfyGraphEdit } from '../graph/ComfyGraphHistory.js';
import { comfyRootGraph } from '../graph/ComfyRootGraph.js';
import { redrawAttachedComfyGraph } from '../graph/ComfyGraphRedraw.js';
import { commitComfyWidgetEdit } from '../graph/ComfyWidgetChange.js';
import { comfyNodeSize } from '../graph/ComfyNodeSize.js';
import type { ComfyNode, ComfyWidget } from '../types/graph.js';

export interface PresentedPromptEdit {
  readonly node: ComfyNode;
  readonly widget: ComfyWidget;
  readonly source: string;
}

const closingEdits = new WeakMap<Document, PresentedPromptEdit>();

/** Identify a settled editor write only while its history step closes on its graph or that graph's root. */
export function closingPromptEdit(document: Document, graph: object): PresentedPromptEdit | null {
  const closingEdit = closingEdits.get(document);
  const edited = closingEdit && comfyNodeGraph(closingEdit.node);
  return edited && (edited === graph || comfyRootGraph(edited) === graph) ? closingEdit : null;
}

/** Observe programmatic widget replacement while preserving native accessors and callback ownership. */
export class PromptWidgetBinding {
  readonly #node: ComfyNode;
  readonly #widget: ComfyWidget;
  readonly #descriptor: PropertyDescriptor | undefined;
  readonly #inheritedAccessor: boolean;
  readonly #changed: (source: string) => void;
  #value: unknown;
  #writing = false;
  #disposed = false;
  #observing = false;

  /** Capture the actual widget once; renderer projections never become value owners. */
  constructor(
    private readonly document: Document,
    node: ComfyNode,
    widget: ComfyWidget,
    changed: (source: string) => void,
  ) {
    this.#node = node;
    this.#widget = widget;
    this.#changed = changed;
    this.#descriptor = Object.getOwnPropertyDescriptor(widget, 'value');
    const original = nativeValueDescriptor(widget);
    this.#inheritedAccessor = !this.#descriptor && !!(original?.get || original?.set);
    this.#value = currentComfyWidgetValue(widget);
    if (this.#descriptor?.configurable === false) return;
    Object.defineProperty(widget, 'value', {
      configurable: true,
      enumerable: original?.enumerable ?? true,
      get: () => (original?.get ? original.get.call(widget) : this.#value),
      set: (value: unknown) => {
        if (original?.set) original.set.call(widget, value);
        else {
          if (original?.get || original?.writable === false)
            throw new TypeError('The native prompt value is read-only.');
          this.#value = value;
        }
        const source: unknown = currentComfyWidgetValue(widget);
        if (!this.#writing && typeof source === 'string') this.#changed(source);
      },
    });
    this.#observing = true;
  }

  /** Read exact serialized text without coercing invalid host values. */
  read(): string {
    return currentComfyWidgetText(this.#widget);
  }

  /**
   * Commit one source edit through native callbacks and one balanced workflow history bracket.
   * A value those callbacks write in its place is reported like any external update.
   * The prompt is a DOM widget the graph canvas never draws, so an edit repaints the canvas
   * only when its callbacks resized the node.
   */
  commit(source: string): void {
    if (this.#disposed || this.#writing || source === currentComfyWidgetValue(this.#widget)) return;
    const node = this.#node;
    const widget = this.#widget;
    const transaction = captureComfyGraphEdit(comfyNodeGraph(node));
    const previous = currentComfyWidgetValue(widget);
    const size = nodeSize(node);
    const outer = closingEdits.get(this.document);
    if (outer) closingEdits.delete(this.document);
    this.#writing = true;
    try {
      transaction(() => {
        commitComfyWidgetEdit(node, widget, source, previous, 'canvas');
        if (nodeSize(node) !== size) redrawAttachedComfyGraph(comfyNodeGraph(node));
        else if (!this.#disposed && currentComfyWidgetValue(widget) === source)
          closingEdits.set(this.document, { node, widget, source });
      });
    } finally {
      if (outer) closingEdits.set(this.document, outer);
      else closingEdits.delete(this.document);
      this.#writing = false;
    }
    // A host owner may rewrite the value while this edit's callbacks run, inside the same step.
    const settled: unknown = currentComfyWidgetValue(widget);
    if (typeof settled === 'string' && settled !== source) this.#changed(settled);
  }

  /** Restore native property ownership while retaining the last committed text. */
  dispose(): void {
    this.#disposed = true;
    if (!this.#observing) return;
    this.#observing = false;
    const value: unknown = currentComfyWidgetValue(this.#widget);
    if (this.#descriptor) {
      Object.defineProperty(
        this.#widget,
        'value',
        this.#descriptor.get || this.#descriptor.set
          ? this.#descriptor
          : { ...this.#descriptor, value },
      );
    } else {
      Reflect.deleteProperty(this.#widget, 'value');
      if (!this.#inheritedAccessor && currentComfyWidgetValue(this.#widget) !== value)
        assignComfyWidgetValue(this.#widget, value);
    }
  }
}

/** Compare node geometry by value; LiteGraph resizes either in place or by replacing `size`. */
function nodeSize(node: ComfyNode): string {
  const size: unknown = comfyNodeSize(node);
  return Array.isArray(size) || ArrayBuffer.isView(size)
    ? Array.from(size as ArrayLike<number>).join('x')
    : '';
}

/** Locate the host's actual value contract, including accessors implemented on native widget classes. */
function nativeValueDescriptor(widget: object): PropertyDescriptor | undefined {
  let current: object | null = widget;
  while (current) {
    const descriptor = Object.getOwnPropertyDescriptor(current, 'value');
    if (descriptor) return descriptor;
    const prototype: unknown = Object.getPrototypeOf(current);
    current = typeof prototype === 'object' && prototype !== null ? prototype : null;
  }
  return undefined;
}
