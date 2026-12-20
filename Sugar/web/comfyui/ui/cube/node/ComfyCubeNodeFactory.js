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
/** Create and identify real Comfy subgraph nodes presented as SugarCubes. */
import { setComfyNodeTitle } from '../../graph/ComfyNodeTitle.js';
import { comfyGraphExtra } from '../../graph/ComfyGraphExtra.js';
import { establishedComfyNodeProperties, replaceComfyNodeProperties, } from '../../graph/ComfyNodeProperties.js';
import { hasComfySubgraphPorts } from '../../graph/ComfySubgraphPorts.js';
import { hasComfyNodeSockets } from '../../graph/ComfyNodeSockets.js';
import { comfyNodePosition } from '../../graph/ComfyNodePosition.js';
import { setComfyCubeFrameSize } from '../../graph/ComfyNodeSize.js';
import { writeComfyVector } from '../../graph/VectorUtils.js';
import { comfyNodeId, setComfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import { hasNativeNodeSubgraph, nativeNodeSubgraph, capturedNativeSubgraphMatch, recheckedNativeSubgraphMatch, } from '../../graph/ComfyNodeSubgraph.js';
import { hasNativeGraphNodes } from '../../graph/GraphQuery.js';
import { isCubeKind } from '../CubeKind.js';
import { isRecord } from '../../types/common.js';
import { initializePromotedWidgetIdentity } from './PromotedWidgetIdentityInitializer.js';
const DEFAULT_SIZE = [720, 480];
const MINIMUM_SIZE = [320, 180];
/** Own the narrow integration boundary between Cube semantics and native nodes. */
export class ComfyCubeNodeFactory {
    #createNode;
    #nodePackMetadata;
    /** Bind native node construction without taking graph insertion ownership. */
    constructor(options) {
        this.#createNode = options.createNode;
        this.#nodePackMetadata = options.nodePackMetadata;
    }
    /** Create one detached registered subgraph instance as a real native node. */
    create(configuration) {
        const candidate = this.#createNode(configuration.subgraph.id);
        const node = requireSubgraphNode(candidate, configuration.subgraph);
        setComfyNodeId(node, requireIdentifier(configuration.instanceId));
        initializePromotedWidgetIdentity(node);
        this.#configure(node, configuration);
        return node;
    }
    /** Decorate Comfy's already-added selection-conversion node in place. */
    adopt(candidate, configuration) {
        const node = requireSubgraphNode(candidate, configuration.subgraph);
        this.#configure(node, configuration);
        return node;
    }
    /** Apply Cube-owned presentation metadata without replacing native lifecycle state. */
    #configure(node, configuration) {
        const instanceId = requireIdentifier(configuration.instanceId);
        const identity = cloneRecord(configuration.identity);
        identity.instance_id = instanceId;
        setComfyNodeTitle(node, configuration.title.trim() || configuration.subgraph.name);
        writeComfyVector(comfyNodePosition(node), finitePair(configuration.position, [0, 0]));
        const size = resolveNativeCubeFrameSize(configuration.size);
        setComfyCubeFrameSize(node, size);
        const kind = configuration.kind === 'draft' ? 'cube_draft' : 'cube';
        replaceComfyNodeProperties(node, {
            ...establishedComfyNodeProperties(node),
            sugarcubes_kind: kind,
            sugarcubes_cube: identity,
            sugarcubes_surface: cloneRecord(configuration.surface),
        });
        this.#nodePackMetadata.apply(node);
    }
}
/** Identify a SugarCube by its durable marker and real native subgraph lifecycle. */
export function isCubeNode(value) {
    if (!isRecord(value) || !isRecord(value.properties))
        return false;
    return (!isSugarMarkedBlueprintNode(value) &&
        isCubeKind(value.properties.sugarcubes_kind) &&
        recheckedNativeSubgraphMatch(value, 'call') &&
        isNativeSubgraph(nativeNodeSubgraph(value)) &&
        isNumericVector(value.pos) &&
        isNumericVector(value.size) &&
        hasComfyNodeSockets(value) &&
        typeof value.connect === 'function' &&
        typeof value.serialize === 'function');
}
/** Identify a Cube before native graph insertion, including unconfigured copied wrappers. */
export function isCubePlacementCandidate(value) {
    if (!isRecord(value) || isSugarMarkedBlueprintNode(value))
        return false;
    if (!capturedNativeSubgraphMatch(value))
        return false;
    if (isRecord(value.properties) && isCubeKind(value.properties.sugarcubes_kind))
        return true;
    return (hasNativeNodeSubgraph(value) &&
        hasDefinitionMetadata(value) &&
        isCubeKind(comfyGraphExtra(nativeNodeSubgraph(value)).sugarcubes_kind));
}
/** Check metadata on the live graph before the placement candidate reads its Cube kind. */
function hasDefinitionMetadata(node) {
    return isRecord(comfyGraphExtra(nativeNodeSubgraph(node)));
}
/** Detect a legacy Blueprint wrapper that retained Sugar markers after native publish. */
export function isSugarMarkedBlueprintNode(value) {
    if (!isRecord(value) || !isRecord(value.properties))
        return false;
    const constructor = Reflect.get(value, 'constructor');
    const comfyClass = (typeof constructor === 'object' && constructor !== null) || typeof constructor === 'function'
        ? Reflect.get(constructor, 'comfyClass')
        : undefined;
    return (typeof comfyClass === 'string' &&
        comfyClass.startsWith('SubgraphBlueprint.') &&
        isCubeKind(value.properties.sugarcubes_kind));
}
/** Return whether the native Cube face represents a workflow-only draft. */
export function isDraftCubeNode(value) {
    return (isCubeNode(value) && establishedComfyNodeProperties(value).sugarcubes_kind === 'cube_draft');
}
/** Return the mutable face state serialized with one native Cube node. */
export function requireCubeSurface(node) {
    const existing = establishedComfyNodeProperties(node).sugarcubes_surface;
    if (isRecord(existing))
        return existing;
    const surface = {};
    establishedComfyNodeProperties(node).sugarcubes_surface = surface;
    return surface;
}
/** Return the validated per-instance identity serialized with one Cube node. */
export function requireCubeIdentity(node) {
    const identity = establishedComfyNodeProperties(node).sugarcubes_cube;
    if (!isRecord(identity)) {
        throw new TypeError(`Cube node '${String(comfyNodeId(node))}' is missing its instance identity.`);
    }
    return identity;
}
/** Validate a newly created or converted native SubgraphNode. */
function requireSubgraphNode(value, expectedSubgraph) {
    if (!isRecord(value) ||
        !recheckedNativeSubgraphMatch(value, 'call') ||
        nativeNodeSubgraph(value) !== expectedSubgraph ||
        !isNumericVector(value.pos) ||
        !isNumericVector(value.size) ||
        !hasComfyNodeSockets(value) ||
        !isRecord(value.properties) ||
        typeof value.connect !== 'function' ||
        typeof value.serialize !== 'function') {
        throw new TypeError('Comfy did not provide a real Comfy subgraph node for the Cube.');
    }
    return value;
}
/** Validate the subgraph definition retained by the native node. */
function isNativeSubgraph(value) {
    return (isRecord(value) &&
        typeof value.id === 'string' &&
        typeof value.name === 'string' &&
        hasNativeGraphNodes(value) &&
        hasComfySubgraphPorts(value));
}
/** Normalize one stable Cube instance identity. */
function requireIdentifier(value) {
    const normalized = value.trim();
    if (!normalized)
        throw new TypeError('Cube instance identity is required.');
    return normalized;
}
/** Normalize one finite pair without retaining caller-owned arrays. */
function finitePair(value, fallback) {
    const x = Number(value[0]);
    const y = Number(value[1]);
    return [Number.isFinite(x) ? x : fallback[0], Number.isFinite(y) ? y : fallback[1]];
}
/** Enforce the minimum finite Cube card size. */
export function resolveNativeCubeFrameSize(value) {
    const [width, height] = finitePair(value, DEFAULT_SIZE);
    return [Math.max(MINIMUM_SIZE[0], width), Math.max(MINIMUM_SIZE[1], height)];
}
/** Clone JSON-safe state before assigning native-node persistence ownership. */
function cloneRecord(value) {
    const parsed = JSON.parse(JSON.stringify(value));
    return isRecord(parsed) ? parsed : {};
}
/** Accept LiteGraph's mutable array and typed-array geometry vectors. */
function isNumericVector(value) {
    return Array.isArray(value) || value instanceof Float32Array || value instanceof Float64Array;
}
