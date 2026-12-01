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
/** Resolve the widget binding stored on a live or serialized Comfy input socket. */
import { comfySocketName, optionalComfySocketName } from './ComfySocketName.js';
import { isRecord, type UnknownRecord } from '../types/common.js';
import type { ComfyInput } from '../types/graph.js';

interface NativeInputWidgetBinding {
  widget?: unknown;
}

/** Return the host binding unchanged, including a malformed or inherited serialized value. */
export function comfyInputWidget<Input extends NativeInputWidgetBinding>(
  input: Input,
): Input['widget'] {
  return input.widget;
}

/** Test the stored binding before the consumer reads its current value again. */
export function hasComfyInputWidget(
  input: UnknownRecord,
): input is UnknownRecord & { widget: UnknownRecord } {
  return isRecord(comfyInputWidget(input));
}

/** Identify serialized input bindings carrying a string name before reading the host field again. */
export function hasNamedSerializedInputWidget(
  input: UnknownRecord,
): input is UnknownRecord & { widget: { name: string } } {
  return hasComfyInputWidget(input) && typeof comfyInputWidget(input).name === 'string';
}

/** Read the binding name without trimming, validating or falling back to the socket label. */
export function comfyInputWidgetName(input: ComfyInput): string | undefined {
  return comfyInputWidget(input)?.name;
}

/** Match the aliases used by native prompt routing, reading each side of a comparison in order. */
export function matchesComfyPromptInput(input: ComfyInput, readFieldName: () => string): boolean {
  return (
    comfyInputWidgetName(input) === readFieldName() || comfySocketName(input) === readFieldName()
  );
}

/** Surface control lookup checks the socket's own name first and tolerates sparse inputs. */
export function matchesComfySurfaceInput(
  input: ComfyInput | null | undefined,
  name: string,
): boolean {
  return optionalComfySocketName(input) === name || optionalComfyInputWidgetName(input) === name;
}

type NamedInput = ComfyInput & { widget: { name: string } };

/** Check the native name's type before a serializer or card policy reads it again. */
export function hasTextInputWidgetName(input: ComfyInput): input is NamedInput {
  return typeof comfyInputWidgetName(input) === 'string';
}

/** Projection only forwards bindings with a nonempty native name. */
export function hasPresentInputWidgetName(input: ComfyInput): input is NamedInput {
  return !!comfyInputWidgetName(input);
}

/** Resolve a sparse or missing boundary input without creating a binding. */
export function optionalComfyInputWidgetName(
  input: ComfyInput | null | undefined,
): string | undefined {
  return input == null ? undefined : comfyInputWidgetName(input);
}

/** Resolve the widget identity before the socket name, preserving an explicitly empty binding. */
export function comfyInputFieldName(input: ComfyInput): string | undefined {
  return comfyInputWidgetName(input) ?? comfySocketName(input);
}
