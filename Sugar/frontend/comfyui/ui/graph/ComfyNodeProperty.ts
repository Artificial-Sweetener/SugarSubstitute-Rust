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
/** Read and apply values through native LiteGraph node properties. */
import { writeWidgetValue } from './Markers.js';
import { isRecord, type UnknownRecord } from '../types/common.js';
import type { ComfyNode } from '../types/graph.js';

/** Read the current record so that each operation observes replacements by native callbacks. */
function comfyNodeProperties(node: ComfyNode): UnknownRecord | undefined {
  return node.properties;
}

/** Re-read the record after validation or assignment, including a replacement installed by a native setter. */
export function establishedComfyNodeProperties(node: ComfyNode): UnknownRecord {
  return (node as Required<Pick<ComfyNode, 'properties'>>).properties;
}

/** Replace the entire native record, retaining the supplied object identity. */
export function replaceComfyNodeProperties(node: ComfyNode, properties: UnknownRecord): void {
  node.properties = properties;
}

/** A surface input can use an own property on the native node as its backing value. */
export function hasComfyNodeProperty(node: ComfyNode, name: string): boolean {
  return Boolean(
    comfyNodeProperties(node) &&
      Object.prototype.hasOwnProperty.call(comfyNodeProperties(node), name),
  );
}

/** Preserve explicit undefined and falsy values, with null for a missing property. */
export function readComfyNodeProperty(node: ComfyNode, name: string): unknown {
  return hasComfyNodeProperty(node, name) ? establishedComfyNodeProperties(node)[name] : null;
}

type PropertySource = 'flavor' | 'import input' | 'serialized property';

/** Establish the property record using the validation accepted by this input source. */
function prepareComfyNodeProperties(node: ComfyNode, source: PropertySource): void {
  if (source === 'flavor') {
    if (!comfyNodeProperties(node) || typeof comfyNodeProperties(node) !== 'object')
      replaceComfyNodeProperties(node, {});
  } else if (!isRecord(comfyNodeProperties(node))) replaceComfyNodeProperties(node, {});
}

/** Prefer the native setter, then use the fallback permitted by the source of the value. */
export function writeComfyNodeProperty(
  node: ComfyNode,
  name: string,
  value: unknown,
  source: PropertySource,
): boolean {
  if (typeof node.setProperty === 'function') {
    try {
      node.setProperty(name, value);
      return true;
    } catch {
      // Older custom nodes sometimes reject the setter while accepting a direct property write.
    }
  }
  prepareComfyNodeProperties(node, source);
  if (
    source === 'import input' &&
    !Object.prototype.hasOwnProperty.call(comfyNodeProperties(node), name)
  )
    return false;
  establishedComfyNodeProperties(node)[name] = value;
  if (typeof node.onPropertyChanged === 'function') {
    try {
      node.onPropertyChanged(name, value);
    } catch {
      // The property was committed before the notification.
    }
  }
  return true;
}

/** Imported inputs and Flavor controls both give a matching live widget first refusal. */
export function writeComfyInputValue(
  node: ComfyNode,
  name: string,
  value: unknown,
  source: 'flavor' | 'import input',
): boolean {
  return writeWidgetValue(node, name, value) || writeComfyNodeProperty(node, name, value, source);
}
