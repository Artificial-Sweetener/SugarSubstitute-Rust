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
/** Bundle the portable backend contract for browser consumers. */
export { isBackendStateMessage } from '../../../../../integrations/shared/BackendValidation.generated.js';
export type { BackendStatus } from '../../../../../integrations/contracts/BackendProtocol.generated.js';

import type { BackendClientMessage as V1 } from '../../../../../integrations/contracts/BackendProtocol.generated.js';
import type { BackendControlMessage } from '../../../../../integrations/contracts/BackendControlsProtocol.generated.js';
/** Watch and retry on v1, optional running controls on v2. */
export type BackendClientMessage = V1 | BackendControlMessage;
