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
/** Adapt graph-owned model widgets to selection receivers while their node cards are absent. */
import { currentComfyWidgetText, hasCurrentComfyWidgetText } from '../graph/ComfyWidgetValue.js';
import { checkedComfyWidgetOptions } from '../graph/ComfyWidgetOptions.js';
import { captureComfyGraphEdit } from '../graph/ComfyGraphHistory.js';
import { commitComfyRecordWidgetEdit } from '../graph/ComfyWidgetChange.js';
import { findComfyWidgetRecord } from '../graph/ComfyNodeWidgets.js';
import { isRecord } from '../types/common.js';
import type { UnknownRecord } from '../types/common.js';
import type { ModelPickerBinding, ModelSelectionReceiver } from './ModelPickerBinding.js';
import { modelGraphLookup } from './ComfyModelGraph.js';

/** Describe a field lifetime owned by a native graph node or a host-only presentation. */
export interface ComfyModelFieldOwner {
  readonly identity: object;
  exists(): boolean;
  /** Make one choice in the field, however it is shown, one undo step of its workflow. */
  readonly edit: (write: () => void) => void;
  receiver(): ModelSelectionReceiver | null;
}

/** Resolve native graph identity once, then validate it against the current workflow on every use. */
export function comfyModelFieldOwner(
  app: unknown,
  root: HTMLElement,
  binding: ModelPickerBinding,
): ComfyModelFieldOwner {
  const lookup = modelGraphLookup(app, binding);
  const unowned = { edit: (write: () => void) => write(), receiver: () => null };
  if (!lookup) return { identity: root, exists: () => root.isConnected, ...unowned };
  const located = lookup();
  if (!located) return { identity: root, exists: () => false, ...unowned };
  const { node, scope } = located;
  const exists = (): boolean => {
    const match = lookup();
    return match?.node === node && match.scope.graph === scope.graph;
  };
  const name = binding.inputName ?? binding.label;
  /** Read the refreshed native widget rather than retaining stale choices after installation. */
  const widget = (): UnknownRecord | null => findComfyWidgetRecord(node, name) ?? null;
  return {
    identity: node,
    exists,
    edit: (write) => captureComfyGraphEdit(scope.graph)(write),
    receiver: () => {
      if (!exists()) return null;
      const current = widget();
      if (!isRecord(current) || !hasCurrentComfyWidgetText(current)) return null;
      const options = checkedComfyWidgetOptions(current);
      const values = Array.isArray(options.values)
        ? options.values.filter((value: unknown): value is string => typeof value === 'string')
        : [];
      return {
        options: values,
        readValue: () => currentComfyWidgetText(current),
        disabled: () => current.disabled === true || options.disabled === true,
        writeValue: (value) => {
          if (!exists() || widget() !== current) throw new Error('The model field was replaced.');
          commitComfyRecordWidgetEdit(node, current, value, 'value', () => name);
        },
      };
    },
  };
}
