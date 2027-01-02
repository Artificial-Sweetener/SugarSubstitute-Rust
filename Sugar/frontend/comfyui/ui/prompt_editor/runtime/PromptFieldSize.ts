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
/** Allocate one field's editor height independently of the node's saved graph geometry. */
import {
  MIN_PROMPT_HEIGHT as MIN_HEIGHT,
  MAX_PROMPT_HEIGHT,
  type PromptHeightMemory,
} from '../../workflow/domain/WorkflowView.js';
import { markPromptResizeRow } from './SugarPromptStyles.js';
import type { PromptDocument } from './PromptDocumentMode.js';

const AUTO_LIMIT = 320;

interface Drag {
  pointer: number;
  y: number;
  scale: number;
  height: number;
  previous: number | null;
}

/** Keep the latest content measurement while a manual size follows the editor across mounts. */
export class PromptFieldSize {
  readonly #handle: HTMLDivElement;
  readonly #unsubscribe: (() => void) | undefined;
  #automatic = MIN_HEIGHT;
  #manual: number | null = null;
  #height: number | null = null;
  #drag: Drag | null = null;
  #row: Element | null = null;

  constructor(
    private readonly element: HTMLElement,
    private readonly layout: (height: number) => void,
    label: string,
    private readonly memory?: PromptHeightMemory,
  ) {
    const handle = (this.#handle = element.ownerDocument.createElement('div'));
    handle.className = 'sc-prompt-resize';
    handle.tabIndex = 0;
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'horizontal');
    handle.setAttribute('aria-valuemin', String(MIN_HEIGHT));
    handle.title = 'Drag to resize. Double-click or press Home to fit text.';
    this.setLabel(label);
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || this.#drag) return;
      event.stopPropagation();
      event.preventDefault();
      const height = this.#height ?? MIN_HEIGHT;
      const scale = element.getBoundingClientRect().height / height || 1;
      handle.setPointerCapture(event.pointerId);
      this.#drag = {
        pointer: event.pointerId,
        y: event.clientY,
        scale,
        height,
        previous: this.#manual,
      };
    });
    handle.addEventListener('pointermove', (event) => {
      const drag = this.#drag;
      if (drag?.pointer !== event.pointerId) return;
      event.stopPropagation();
      this.#size(drag.height + (event.clientY - drag.y) / drag.scale);
    });
    handle.addEventListener('pointercancel', (event) => {
      if (this.#drag?.pointer !== event.pointerId) return;
      this.#size(this.#drag.previous);
      this.#drag = null;
    });
    handle.addEventListener('lostpointercapture', (event) => {
      const drag = this.#drag;
      if (drag?.pointer !== event.pointerId) return;
      this.#drag = null;
      if (this.#manual !== drag.previous) this.memory?.record(this.#manual);
    });
    handle.addEventListener('dblclick', (event) => {
      event.stopPropagation();
      this.#commit(null);
    });
    handle.addEventListener('keydown', (event) => {
      if (!['ArrowUp', 'ArrowDown', 'Home'].includes(event.key)) return;
      event.stopPropagation();
      event.preventDefault();
      const step = event.shiftKey ? 1 : 16;
      if (this.#drag) return;
      this.#commit(
        event.key === 'Home'
          ? null
          : (this.#height ?? MIN_HEIGHT) + (event.key === 'ArrowDown' ? step : -step),
      );
    });
    element.style.minHeight = element.style.height = String(MIN_HEIGHT) + 'px';
    element.append(handle);
    const saved = memory?.read();
    if (saved != null) this.#size(saved);
    this.#unsubscribe = memory?.subscribe(() => {
      if (!this.#drag) this.#size(memory.read());
    });
  }

  /** The native row is known only after the editor has been inserted or relocated. */
  placed(): void {
    this.#row = markPromptResizeRow(this.#row, this.element);
  }

  /** Stop listening for desktop adoption when the document is retired. */
  dispose(): void {
    this.#drag = null;
    this.#row = markPromptResizeRow(this.#row, null);
    this.#unsubscribe?.();
  }

  /** Reset also clears a manual preference whose height happens to match auto-fit. */
  #commit(height: number | null): void {
    this.#size(height);
    this.memory?.record(this.#manual);
  }

  /** Follow the same node title as the editable document. */
  setLabel(label: string): void {
    this.#handle.setAttribute('aria-label', 'Resize ' + label);
  }

  /** Text growth affects auto-fit only, including when a drag exceeds the automatic limit. */
  measure(contentHeight: number): void {
    this.#automatic = Math.min(AUTO_LIMIT, Math.ceil(contentHeight));
    this.#size(this.#manual);
  }

  /** Publish one allocation to the DOM and the presentation geometry owner. */
  #size(manual: number | null): void {
    this.#manual =
      manual === null
        ? null
        : Math.min(MAX_PROMPT_HEIGHT, Math.max(MIN_HEIGHT, Math.round(manual)));
    const height = this.#manual ?? Math.max(MIN_HEIGHT, this.#automatic);
    if (height === this.#height) return;
    this.#height = height;
    this.element.style.height = String(height) + 'px';
    this.#handle.setAttribute('aria-valuenow', String(height));
    this.#handle.setAttribute('aria-valuetext', String(height) + ' pixels');
    this.layout(height);
  }
}

/** Layout inputs for both document panes and independently sized workflow fields. */
export interface PromptSizeOptions {
  /** The whole text file shown in a pane, or null for a field. */
  readonly document: PromptDocument | null;
  readonly layout: (height: number) => void;
  readonly label: string;
  readonly heightMemory?: PromptHeightMemory;
}

/** A document fills its pane. Only workflow fields have an independent allocation. */
export function sizePromptEditor(
  element: HTMLElement,
  options: PromptSizeOptions,
): PromptFieldSize | null {
  element.style.width = '100%';
  element.style.position = 'relative';
  if (!options.document)
    return new PromptFieldSize(element, options.layout, options.label, options.heightMemory);
  element.classList.add('sc-prompt-document');
  element.style.minHeight = '0';
  element.style.height = '100%';
  return null;
}
