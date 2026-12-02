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
/** Read and temporarily replace the node flags that Comfy uses for collapse and widget visibility. */
import { isRecord, type UnknownRecord } from '../types/common.js';
import type { ComfyNode } from '../types/graph.js';

/** Keep the raw record for snapshotting. */
export function comfyNodeFlags(node: ComfyNode): ComfyNode['flags'] {
  return node.flags;
}

/** A typed native node exposes true only for the literal collapsed flag. */
export function comfyNodeCollapsed(node: ComfyNode): boolean {
  return node.flags?.collapsed === true;
}

/** Geometry validates the record first and asks the live node for it again after that check. */
export function checkedComfyNodeCollapsed(node: { flags?: unknown }): boolean {
  return isRecord(node.flags) && node.flags.collapsed === true;
}

/** Read authored layout flags from the top-level record, then from the historical extra field. */
export function authoredComfyNodeFlags(layout: {
  flags?: unknown;
  extra?: unknown;
}): UnknownRecord | null {
  return isRecord(layout.flags)
    ? layout.flags
    : isRecord(layout.extra) && isRecord(layout.extra.flags)
      ? layout.extra.flags
      : null;
}

/** Apply an independent copy of the authored record to the native graph node. */
export function applyAuthoredComfyNodeFlags(
  node: ComfyNode,
  layout: { flags?: unknown; extra?: unknown },
): void {
  const flags = authoredComfyNodeFlags(layout);
  if (flags) node.flags = { ...flags };
}

/** Capture before other presentation changes. Restore through the native setter, then release inherited fields. */
export function rememberComfyFaceFlags(node: ComfyNode): () => void {
  const owned = Object.hasOwn(node, 'flags');
  const value = node.flags;
  return () => {
    Reflect.set(node, 'flags', value);
    if (!owned) Reflect.deleteProperty(node, 'flags');
  };
}

/** A projected face receives an expanded copy after widget labels have been prepared. */
export function expandComfyFaceFlags(node: ComfyNode): void {
  const flags = node.flags;
  node.flags = { ...(isRecord(flags) ? flags : {}), collapsed: false };
}

/** Query expanded widget eligibility synchronously while preserving the flag record and its ownership. */
export function withExpandedComfyWidgetFlags<T>(node: ComfyNode, inspect: () => T): T {
  const flags = node.flags;
  const owned = Object.prototype.hasOwnProperty.call(node, 'flags');
  if (flags?.collapsed === true) node.flags = { ...flags, collapsed: false };
  try {
    return inspect();
  } finally {
    if (flags?.collapsed === true) {
      if (owned) node.flags = flags;
      else {
        delete node.flags;
        // Comfy 1.57 keeps flags behind an accessor: the expanded copy was stored, not shadowed.
        if (node.flags !== flags) node.flags = flags;
      }
    }
  }
}
