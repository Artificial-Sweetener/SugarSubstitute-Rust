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
/** Open a `.sugar` file dropped on the page as its own workflow, as Open Sugar Script does. */

import type { WorkflowFileIntent } from '../core/file_drag/DraggedFiles.js';

const MAX_SOURCE_BYTES = 1_000_000;

interface SugarScriptFileDropFeedback {
  push?(severity: string, summary: string, detail?: string): unknown;
}

export interface SugarScriptFileDropAdapterOptions {
  document: Document;
  /** Open one script, by its file name and text, in a workflow tab of its own. */
  beginFile(file: File, active: () => boolean): WorkflowFileIntent;
  openFile(name: string, source: string, intent: WorkflowFileIntent): Promise<unknown>;
  feedback?: SugarScriptFileDropFeedback | null;
  readErrorMessage(error: unknown): string;
}

/** Own capture-phase interception only for a single bounded `.sugar` file. */
export class SugarScriptFileDropAdapter {
  readonly #document: Document;
  readonly #openFile: SugarScriptFileDropAdapterOptions['openFile'];
  readonly #beginFile: SugarScriptFileDropAdapterOptions['beginFile'];
  #generation = 0;
  readonly #feedback: SugarScriptFileDropFeedback | null;
  readonly #readErrorMessage: (error: unknown) => string;
  readonly #onDragOver = (event: DragEvent): void => this.#handleDragOver(event);
  readonly #onDrop = (event: DragEvent): void => this.#handleDrop(event);
  #active = false;

  /** Bind document, the open use case, and host feedback. */
  constructor(options: SugarScriptFileDropAdapterOptions) {
    this.#document = options.document;
    this.#openFile = options.openFile;
    this.#beginFile = options.beginFile;
    this.#feedback = options.feedback ?? null;
    this.#readErrorMessage = options.readErrorMessage;
  }

  /** Start idempotent file interception without changing other Comfy drops. */
  setup(): void {
    if (this.#active) return;
    this.#active = true;
    this.#document.addEventListener('dragover', this.#onDragOver, true);
    this.#document.addEventListener('drop', this.#onDrop, true);
  }

  /** Release document listeners when the host lifecycle ends. */
  dispose(): void {
    if (!this.#active) return;
    this.#active = false;
    this.#generation++;
    this.#document.removeEventListener('dragover', this.#onDragOver, true);
    this.#document.removeEventListener('drop', this.#onDrop, true);
  }

  /** Advertise copy behavior only when the payload is one `.sugar` file. */
  #handleDragOver(event: DragEvent): void {
    const file = readSugarFile(event.dataTransfer);
    if (!file) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  }

  /** Read and open one bounded source file while suppressing Comfy's unknown-file path. */
  #handleDrop(event: DragEvent): void {
    const file = readSugarFile(event.dataTransfer);
    if (!file) return;
    event.preventDefault();
    // The tab strip can still consume the drop position from its document capture listener.
    event.stopPropagation();
    void this.#open(file);
  }

  /** Contain file read and compilation failures at the user-visible host boundary. */
  async #open(file: File): Promise<void> {
    try {
      if (file.size > MAX_SOURCE_BYTES) throw new Error('SugarScript source exceeds 1 MB.');
      const generation = ++this.#generation;
      const intent = this.#beginFile(file, () => this.#active && generation === this.#generation);
      const source = await file.text();
      intent.requireCurrent();
      await this.#openFile(file.name, source, intent);
    } catch (error: unknown) {
      this.#feedback?.push?.('error', 'Sugar script not opened', this.#readErrorMessage(error));
    }
  }
}

/** Return exactly one `.sugar` file and leave every other drop untouched. */
function readSugarFile(transfer: DataTransfer | null): File | null {
  const files = transfer ? [...transfer.files] : [];
  if (files.length !== 1) return null;
  const file = files[0];
  return file?.name.toLocaleLowerCase().endsWith('.sugar') ? file : null;
}
