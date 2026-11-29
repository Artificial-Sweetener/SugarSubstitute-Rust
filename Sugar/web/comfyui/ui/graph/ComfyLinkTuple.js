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
/** Read the positional link format used in saved Comfy workflows and subgraph definitions. */
const fields = [
    'id',
    'originId',
    'originSlot',
    'targetId',
    'targetSlot',
    'type',
    'parentId',
];
/** Read a single positional field so marker migration can resolve its named fallback lazily. */
export function linkTupleField(tuple, field) {
    return tuple?.[fields.indexOf(field)];
}
/** Replace a copied node ID while preserving all unrelated tuple fields. */
export function setLinkTupleEndpoint(tuple, field, id) {
    tuple[fields.indexOf(field)] = id;
}
/** Subgraph serialization consumes the iterator through the optional parent after checking length. */
export function readSerializedLinkTuple(tuple) {
    if (tuple.length <= fields.indexOf('targetSlot'))
        return null;
    const values = Object.create(null);
    let index = 0;
    let field = fields[0];
    for (const value of tuple) {
        values[field] = value;
        field = fields[++index];
        if (field === undefined)
            break;
    }
    return values;
}
