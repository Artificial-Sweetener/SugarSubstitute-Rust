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
/** Generated from backend-v2.schema.json by scripts/integrations/generate-backend-contract.ts. */
/** Describe the schema-defined BackendReloadMessage wire value. */
export type BackendReloadMessage = {
  readonly protocol: 'sugarcubes.backend';
  readonly version: 2;
  readonly session: string;
  readonly type: 'reload';
  readonly revision: number;
};
/** Describe the schema-defined BackendRestartMessage wire value. */
export type BackendRestartMessage = {
  readonly protocol: 'sugarcubes.backend';
  readonly version: 2;
  readonly session: string;
  readonly type: 'restart';
  readonly revision: number;
  readonly scope: 'owned';
};
/** Describe the schema-defined BackendControlMessage wire value. */
export type BackendControlMessage = BackendReloadMessage | BackendRestartMessage;
/** Describe every version-two backend command. */
export type BackendCommands = BackendReloadMessage | BackendRestartMessage;
