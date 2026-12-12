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
/** Encode the JSON keys persisted by schema-one relation metadata. */
import { isRecord } from '../../types/common.js';
/** Address a Cube member independently of host-assigned node numbers. */
export function cubeRelationNode(instance, symbol) {
    return JSON.stringify(['cube', instance, symbol]);
}
/** Keep ordinary root nodes in a disjoint namespace. */
export function rootRelationNode(id) {
    return JSON.stringify(['node', id]);
}
/** Pair an already encoded node with its unmodified input name. */
export function relationField(node, name) {
    return JSON.stringify([node, name]);
}
/** Reject partial identities instead of matching a different Cube by symbol. */
export function readCubeRelationNode(value) {
    let parts;
    try {
        parts = JSON.parse(value);
    }
    catch (error) {
        if (error instanceof SyntaxError)
            return null;
        throw error;
    }
    if (!Array.isArray(parts) || parts.length !== 3 || parts[0] !== 'cube')
        return null;
    const instance = parts[1], symbol = parts[2];
    return validPart(instance) && validPart(symbol) ? { instance, symbol } : null;
}
/** Validate the stable endpoint of a compiled or legacy link. */
export function importedRelationNode(endpoint) {
    if (!isRecord(endpoint))
        return null;
    const { instance_id: instance, node_symbol: symbol } = endpoint;
    return validPart(instance) && validPart(symbol) ? cubeRelationNode(instance, symbol) : null;
}
/** Keep only complete field endpoints. */
export function importedRelationField(endpoint) {
    const node = importedRelationNode(endpoint);
    return node && isRecord(endpoint) && validPart(endpoint.input_name)
        ? relationField(node, endpoint.input_name)
        : null;
}
/** Preserve spelling and punctuation in the public key. */
function validPart(value) {
    return typeof value === 'string' && value.trim().length > 0;
}
