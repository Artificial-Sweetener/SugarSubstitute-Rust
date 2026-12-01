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
/** Read and replace the installed LiteGraph node factory without binding it to a stale host. */
import type { ComfyNode } from '../types/graph.js';
import { isRecord } from '../types/common.js';
import type { UnknownRecord } from '../types/common.js';

export type NativeCreateNode = (type: string, title?: string, options?: UnknownRecord) => unknown;

export interface ComfyNodeFactorySlot<T = unknown> {
  createNode?: T;
}

export interface ComfyNodeFactoryHost
  extends UnknownRecord,
    ComfyNodeFactorySlot<NativeCreateNode> {
  createNode: NativeCreateNode;
}

/** Preserve the actual callable or missing value for each caller's capability policy. */
export function nativeNodeFactory<T>(host: { createNode: T }): T;
/** Untyped runtime capabilities return the raw value for the caller to validate. */
export function nativeNodeFactory(host: object): unknown;
/** Read an accessor once and preserve the native function identity. */
export function nativeNodeFactory(host: object): unknown {
  return (host as ComfyNodeFactorySlot).createNode;
}

/** Validate the mutable registry before installing a picker or preparing a placement. */
export function comfyNodeFactoryHost(value: unknown): ComfyNodeFactoryHost | null {
  return isRecord(value) && typeof nativeNodeFactory(value) === 'function'
    ? (value as ComfyNodeFactoryHost)
    : null;
}

/** Replace the native slot after the picker has checked its previous owner. */
export function replaceNativeNodeFactory(
  host: ComfyNodeFactoryHost,
  factory: NativeCreateNode,
): void {
  host.createNode = factory;
}

/** Reacquire the renderer's current factory for each serialized widget rehydration. */
export function createLiveComfyNode(host: LiteGraphHost | null, type: string): ComfyNode | null {
  return host ? (Reflect.apply(nativeNodeFactory(host), host, [type]) ?? null) : null;
}
