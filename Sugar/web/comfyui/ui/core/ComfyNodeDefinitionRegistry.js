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
/** Bind each method the application has to its receiver; one it lacks stays absent. */
export function comfyNodeDefinitionRegistry(application) {
    const app = isRecord(application) ? application : {};
    const registerNodeDef = app.registerNodeDef;
    const updateVueAppNodeDefs = app.updateVueAppNodeDefs;
    return {
        ...(typeof registerNodeDef === 'function' && {
            register: async (type, definition) => {
                await registerNodeDef.call(app, type, definition);
            },
        }),
        ...(typeof updateVueAppNodeDefs === 'function' && {
            publish: async (definitions) => {
                await updateVueAppNodeDefs.call(app, definitions);
            },
        }),
    };
}
