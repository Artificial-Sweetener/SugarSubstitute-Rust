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
/** Generated from canvas-renderer.schema.json by scripts/integrations/generate-canvas-renderer-contract.ts. */
/** Describe the schema-defined CanvasRendererChoice wire value. */
export type CanvasRendererChoice = { readonly value: string; readonly name: string };
/** Describe the schema-defined CanvasRendererStateMessage wire value. */
export type CanvasRendererStateMessage = {
  readonly protocol: 'sugarcubes.canvas-renderer';
  readonly version: 1;
  readonly session: string;
  readonly type: 'state';
  readonly revision: number;
  readonly active: string;
  readonly fallback: string;
  readonly choices: readonly CanvasRendererChoice[];
};
/** Describe the schema-defined CanvasRendererWatchMessage wire value. */
export type CanvasRendererWatchMessage = {
  readonly protocol: 'sugarcubes.canvas-renderer';
  readonly version: 1;
  readonly session: string;
  readonly type: 'watch';
};
/** Describe the schema-defined CanvasRendererPreferenceMessage wire value. */
export type CanvasRendererPreferenceMessage = {
  readonly protocol: 'sugarcubes.canvas-renderer';
  readonly version: 1;
  readonly session: string;
  readonly type: 'preference';
  readonly value: string;
};
/** Describe the schema-defined CanvasRendererClientMessage wire value. */
export type CanvasRendererClientMessage =
  | CanvasRendererWatchMessage
  | CanvasRendererPreferenceMessage;
/** Describe every version-one canvas renderer message. */
export type CanvasRendererMessage =
  | CanvasRendererStateMessage
  | CanvasRendererWatchMessage
  | CanvasRendererPreferenceMessage;
