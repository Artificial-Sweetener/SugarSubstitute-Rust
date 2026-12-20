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
/** Read save identities from graph-owned Cube nodes. */
import { comfyNodeTitle } from '../../graph/ComfyNodeTitle.js';
import { comfyGraphExtra } from '../../graph/ComfyGraphExtra.js';
import { comfyNodeSize } from '../../graph/ComfyNodeSize.js';
import { comfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import { nativeNodeSubgraph } from '../../graph/ComfyNodeSubgraph.js';
import { isRecord } from '../../types/common.js';
import { requireCubeIdentity, requireCubeSurface } from './ComfyCubeNodeFactory.js';
import { readInstanceId } from './CubeNodeCatalog.js';
import { decodeModelRequirement } from '../ModelRequirement.js';
/** Read the explicit family through the same instance-first identity owner used by persistence. */
export function readCubeTargetModel(node) {
    return readString(readNodeMetadata(node).target_model);
}
/** Retain canonical-document requirements until an instance receives an explicit assignment. */
export function readCubeModelRequirement(node) {
    const document = hasDefinitionRecord(node, 'sugarcubes_document')
        ? comfyGraphExtra(nativeNodeSubgraph(node)).sugarcubes_document
        : {};
    const metadata = isRecord(document.metadata) ? document.metadata : {};
    return decodeModelRequirement(readNodeMetadata(node).model_requirements ?? metadata.model_requirements);
}
/** Return every persistable Cube node from the live native catalog. */
export function listCubeNodeInstances(nodes) {
    const instances = [];
    for (const node of nodes) {
        const metadata = readNodeMetadata(node);
        const cubeId = readString(metadata.cube_id);
        const definitionId = readString(nativeNodeSubgraph(node).id);
        if (!cubeId || !definitionId)
            continue;
        instances.push({
            nodeId: String(comfyNodeId(node)),
            definitionId,
            cubeId,
            defaultAlias: readString(metadata.default_alias) || comfyNodeTitle(node) || cubeId,
            instanceId: readInstanceId(node),
            cubeVersion: readString(metadata.cube_version),
            cubeRevisionRef: readString(metadata.cube_revision_ref),
            cubeDefinitionKey: readString(metadata.cube_definition_key),
            targetModel: readString(metadata.target_model),
            supportedModels: readStrings(metadata.supported_models),
            description: readOptionalString(metadata, 'description'),
            surfaceSize: [Number(comfyNodeSize(node)[0]), Number(comfyNodeSize(node)[1])],
            surfaceState: cloneRecord(requireCubeSurface(node)),
            modelRequirements: readCubeModelRequirement(node),
        });
    }
    return instances;
}
/** Narrow metadata on the attached definition while respecting a subsequent native getter read. */
function hasDefinitionRecord(node, key) {
    return isRecord(comfyGraphExtra(nativeNodeSubgraph(node))?.[key]);
}
/** Prefer instance-owned metadata while retaining definition fallback metadata. */
function readNodeMetadata(node) {
    const identity = requireCubeIdentity(node);
    if (Object.keys(identity).length)
        return identity;
    return hasDefinitionRecord(node, 'sugarcubes_cube')
        ? comfyGraphExtra(nativeNodeSubgraph(node)).sugarcubes_cube
        : {};
}
/** Read unique non-empty strings from an untrusted metadata value. */
function readStrings(value) {
    if (!Array.isArray(value))
        return [];
    return Array.from(new Set(value.map(readString).filter(Boolean)));
}
/** Read one trimmed string. */
function readString(value) {
    return typeof value === 'string' ? value.trim() : '';
}
/** Preserve an intentionally empty description while omitting unavailable legacy metadata. */
function readOptionalString(metadata, key) {
    if (!Object.prototype.hasOwnProperty.call(metadata, key))
        return null;
    return readString(metadata[key]);
}
/** Clone JSON-safe face state before crossing into save orchestration. */
function cloneRecord(value) {
    if (!isRecord(value))
        return {};
    const parsed = JSON.parse(JSON.stringify(value));
    return isRecord(parsed) ? parsed : {};
}
