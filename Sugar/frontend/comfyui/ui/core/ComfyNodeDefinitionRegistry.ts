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
/** Reach the two application methods Comfy offers for node definitions after startup. */

import { isRecord } from '../types/common.js';
import type { UnknownRecord } from '../types/common.js';

/** What the running Comfy application can do with a node definition once it has started. */
export interface ComfyNodeDefinitionRegistry {
  /** Register or replace one node type; absent where Comfy cannot. */
  readonly register?: (type: string, definition: UnknownRecord) => Promise<void>;
  /** Replace the definitions Comfy's node library and search show; absent where Comfy cannot. */
  readonly publish?: (definitions: Record<string, UnknownRecord>) => Promise<void>;
}

/** Bind each method the application has to its receiver; one it lacks stays absent. */
export function comfyNodeDefinitionRegistry(application: unknown): ComfyNodeDefinitionRegistry {
  const app = isRecord(application) ? application : {};
  const registerNodeDef = app.registerNodeDef;
  const updateVueAppNodeDefs = app.updateVueAppNodeDefs;
  return {
    ...(typeof registerNodeDef === 'function' && {
      register: async (type: string, definition: UnknownRecord) => {
        await registerNodeDef.call(app, type, definition);
      },
    }),
    ...(typeof updateVueAppNodeDefs === 'function' && {
      publish: async (definitions: Record<string, UnknownRecord>) => {
        await updateVueAppNodeDefs.call(app, definitions);
      },
    }),
  };
}
