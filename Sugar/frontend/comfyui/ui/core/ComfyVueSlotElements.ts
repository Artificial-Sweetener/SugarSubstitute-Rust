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
/** Resolve the native socket elements mounted by the Vue renderer. */
import { COMFY_NODE_ID_SELECTOR } from './ComfyNodeCardLandmarks.js';

/** Nodes 2.0 socket wrapper used to preserve the native hit target. */
export const COMFY_SLOT = '.lg-slot';
/** Visible connection point inside the native wrapper. */
export const COMFY_SLOT_DOT = '[data-testid="slot-connection-dot"]';
/**
 * The element showing a socket's name: a span carrying the slot text class, the label of the
 * editable text a newer host draws the name with, or the span marked as the slot's label part.
 */
const COMFY_SLOT_LABEL =
  '.text-node-component-slot-text, .editable-text > :not(input), [data-part="slot-label"]:not(input, :has(input))';
const slotIndex = '[data-slot-index]';
const slotShell = `${COMFY_SLOT}, ${COMFY_SLOT_DOT}, ${COMFY_NODE_ID_SELECTOR}${slotIndex}, ${slotIndex}`;

/** Keep a native wrapper, dot or indexed socket as well as ancestors of each form. */
export function containsComfySlot(element: HTMLElement): boolean {
  return element.matches(slotShell) || element.querySelector(slotShell) !== null;
}

/** Read the first direct body's row containing a socket and preserve native order on each side. */
export function readComfySlotRow(
  body: HTMLElement,
): { row: HTMLElement; inputSlots: HTMLElement[]; outputSlots: HTMLElement[] } | null {
  const row = [...body.children].find(
    (child): child is HTMLElement =>
      child instanceof HTMLElement && child.querySelector(COMFY_SLOT) !== null,
  );
  return row
    ? {
        row,
        inputSlots: [...row.querySelectorAll<HTMLElement>('.lg-slot--input')],
        outputSlots: [...row.querySelectorAll<HTMLElement>('.lg-slot--output')],
      }
    : null;
}

/** The element showing one socket's name; none for a socket drawn as a bare dot. */
export function findComfySlotLabel(slot: HTMLElement): HTMLElement | null {
  return slot.querySelector<HTMLElement>(COMFY_SLOT_LABEL);
}

/** The element carrying a socket's key: its node, side and index. */
export const COMFY_SLOT_KEY = '[data-slot-key]';
const SLOT_KEY_PATTERN = /^(.+)-(in|out)-(\d+)$/;

/** A socket key's node, side and index. */
export interface ComfySlotKey {
  nodeId: string;
  direction: 'input' | 'output';
  index: number;
}

/** Read the node, side and index of the socket a keyed element belongs to; none for another form. */
export function readComfySlotKey(element: HTMLElement): ComfySlotKey | null {
  const match = SLOT_KEY_PATTERN.exec(element.dataset.slotKey ?? '');
  if (!match) return null;
  const [, nodeId = '', side, index] = match;
  return { nodeId, direction: side === 'in' ? 'input' : 'output', index: Number(index) };
}
