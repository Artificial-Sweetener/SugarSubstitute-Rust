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
/** Resolve names and display labels on Comfy's live node sockets. */
import type { ComfyInput, ComfyOutput } from '../types/graph.js';

type Socket = ComfyInput | ComfyOutput;

/** Read the exact native spelling used for wiring, workflow identity and presentation. */
export function comfySocketName(socket: Socket): string | undefined {
  return socket.name;
}

/** A sparse lookup can miss while the native node is being restored. */
export function optionalComfySocketName(socket: Socket | null | undefined): string | undefined {
  return socket?.name;
}

/** Keep the original second read for version-boundary matching, including dynamic getters. */
export function comfyVersionSocketName(socket: Socket): string {
  return typeof socket.name === 'string' ? socket.name : '';
}

/** Synchronize a published output only when its current name differs. */
export function synchronizeComfySocketName(socket: Socket, name: string): boolean {
  if (socket.name === name) return false;
  socket.name = name;
  return true;
}

function nonblank(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function labelOrOrdinal(label: unknown, direction: 'input' | 'output', index: number): string {
  return nonblank(label) ?? `${direction}.${String(index)}`;
}

/** Prompt endpoint traversal snapshots both native fields before choosing the leaf name. */
export function comfyLeafInputName(input: ComfyInput, index: number): string {
  const name = input.name;
  const label = input.label;
  return nonblank(name) ?? labelOrOrdinal(label, 'input', index);
}

/** Proximity matching consults the current label only when the socket has no usable name. */
export function comfyProximitySocketName(
  slot: ComfyInput | ComfyOutput,
  index: number,
  direction: 'input' | 'output',
): string {
  return nonblank(slot.name) ?? labelOrOrdinal(slot.label, direction, index);
}

/** Prompt role inference preserves an explicit empty socket name and raw label text. */
export function comfyPromptRoleInputText(input: ComfyInput): string {
  return input.name ?? input.label ?? '';
}
