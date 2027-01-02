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
/** Carry immutable canvas-return preparation through the existing queue observation lifetime. */
import type { CanvasDocument } from '../../../../../integrations/contracts/CanvasProtocol.generated.js';
import type { CanvasImageRegion } from '../../../../../integrations/contracts/CanvasImageRegion.js';

/** The route responsible for capturing the workflow after shared seed preparation. */
export type WorkflowExecutionRoute = 'native' | 'cube';

/** Attribute each output to a captured document and ordered mask collection, or an actionable refusal. */
export type WorkflowCanvasReturn =
  | {
      readonly kind: 'region';
      readonly executionPath: string;
      readonly canvasId: string;
      readonly document: CanvasDocument;
      readonly regions: readonly CanvasImageRegion[];
    }
  | { readonly kind: 'unavailable'; readonly executionPath: string; readonly message: string };

/** Translate a completed canonical prompt through its captured input facts, without consulting the live graph. */
export interface WorkflowCanvasPreparation {
  resolve(prompt: unknown): readonly WorkflowCanvasReturn[];
}

/** Replace one captured loader output with an immutable processed asset during canonical preparation. */
export interface WorkflowPreparedInput {
  readonly nodePath: string;
  readonly classType: string;
  readonly field: string;
  readonly file: string;
  readonly slot: number;
  readonly kind: 'image' | 'mask';
  readonly preparedFile: string;
}

/** Keep transient return metadata outside the serialized workflow and PNG metadata. */
export interface WorkflowPromptPreparation {
  readonly payload: unknown;
  readonly canvas?: WorkflowCanvasPreparation;
  readonly preparedInputs?: readonly WorkflowPreparedInput[];
}
