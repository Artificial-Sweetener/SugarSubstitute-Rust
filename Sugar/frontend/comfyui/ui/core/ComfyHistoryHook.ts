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
/** Own one native history callback without taking ownership of an extension above it. */
import { captureComfyHistoryMethod } from '../graph/ComfyHistoryMethod.js';
import type { UnknownRecord } from '../types/common.js';

type HistorySlot =
  | 'onBeforeChange'
  | 'onAfterChange'
  | 'emitBeforeChange'
  | 'emitAfterChange'
  | 'undoRedo'
  | 'undo'
  | 'redo'
  | 'captureCanvasState';
export type Notification = (this: unknown, ...args: unknown[]) => unknown;

/** Pair the validated original with an installation that can release only its own callback. */
export interface HistoryHook {
  readonly original: Notification | undefined;
  install(callback: Notification): () => void;
}

/** Choose the canvas pair together and let each invocation follow the installed receiver chain. */
export function captureComfyCanvasHistory(canvas: UnknownRecord) {
  return {
    before: captureComfyHistoryMethod(canvas, 'emitBeforeChange'),
    after: captureComfyHistoryMethod(canvas, 'emitAfterChange'),
  };
}

/**
 * Comfy's own recorder of what changed since the last step in a workflow's history. There is none
 * while a step is still open: Comfy records that one itself when it ends.
 */
export function comfyStepRecorder(tracker: UnknownRecord) {
  return Number(tracker.changeCount) > 0
    ? null
    : captureComfyHistoryMethod(tracker, 'captureCanvasState');
}

/** Test optional history protocols without installing a missing emitter or capture method. */
export function hasHistoryCallback(owner: UnknownRecord, key: HistorySlot): boolean {
  return typeof owner[key] === 'function';
}

/** Validate every member of a callback pair before publishing either wrapper. */
export function prepareHistoryHook(owner: UnknownRecord, key: HistorySlot): HistoryHook {
  const original = owner[key];
  const descriptor = Object.getOwnPropertyDescriptor(owner, key);
  if (
    (original != null && typeof original !== 'function') ||
    (descriptor ? !descriptor.writable : !Object.isExtensible(owner))
  )
    throw new TypeError(`Comfy history callback ${key} cannot be wrapped.`);
  return {
    original: typeof original === 'function' ? (original as Notification) : undefined,
    install(callback) {
      if (owner[key] !== original)
        throw new TypeError(`Comfy history callback ${key} changed during installation.`);
      Object.defineProperty(
        owner,
        key,
        descriptor
          ? { ...descriptor, value: callback }
          : { configurable: true, writable: true, value: callback },
      );
      return () => {
        if (owner[key] !== callback) return;
        if (descriptor) Object.defineProperty(owner, key, descriptor);
        else Reflect.deleteProperty(owner, key);
      };
    },
  };
}
