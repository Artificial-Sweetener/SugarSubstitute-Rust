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
/** Transfer live instance state between native definitions through stable node and field identities. */
import { comfySocketName } from '../../graph/ComfySocketName.js';
import { copyComfyNodeMode } from '../../graph/ComfyNodeExecutionMode.js';
import { establishedComfyNodeProperties } from '../../graph/ComfyNodeProperties.js';
import { comfyNodeOutputs } from '../../graph/ComfyNodeSockets.js';
import { comfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import { nativeNodeSubgraph } from '../../graph/ComfyNodeSubgraph.js';
import { nativeGraphNodes } from '../../graph/GraphQuery.js';
import { writeComfyInputValue } from '../../graph/ComfyNodeProperty.js';
import { captureNodeWidgetValues } from '../../graph/WorkflowWidgetSnapshotCapture.js';
import { isRecord, replaceRecordContents } from '../../types/common.js';
import { parseCubeSurfaceState, serializeCubeSurfaceState, } from '../../surface/CubeSurfaceState.js';
import { requireCubeSurface } from './ComfyCubeNodeFactory.js';
/** Apply source live values and presentation state only where stable identities still match. */
export function transferCubeInstanceState(source, target) {
    const sourceBySymbol = indexNodesBySymbol(source);
    const targetBySymbol = indexNodesBySymbol(target);
    for (const [symbol, sourceNode] of sourceBySymbol) {
        const targetNode = targetBySymbol.get(symbol);
        if (!targetNode)
            continue;
        transferNodeFields(sourceNode, targetNode);
        copyComfyNodeMode(sourceNode, targetNode);
    }
    const surface = transferSurfaceState(source, target, sourceBySymbol, targetBySymbol);
    replaceRecordContents(requireCubeSurface(target), serializeCubeSurfaceState(surface));
}
/** Transfer name-addressed serialized widget values without overwriting target-only defaults. */
function transferNodeFields(source, target) {
    for (const [name, value] of Object.entries(captureNodeWidgetValues(source))) {
        writeComfyInputValue(target, name, value, 'import input');
    }
}
/** Re-key matching card state from old runtime IDs onto the replacement definition. */
function transferSurfaceState(source, target, sourceBySymbol, targetBySymbol) {
    const sourceState = parseCubeSurfaceState(requireCubeSurface(source));
    const targetState = parseCubeSurfaceState(requireCubeSurface(target));
    const sourceSymbolById = new Map([...sourceBySymbol].map(([symbol, node]) => [String(comfyNodeId(node)), symbol]));
    const targetIdBySymbol = new Map([...targetBySymbol].map(([symbol, node]) => [symbol, String(comfyNodeId(node))]));
    const cards = { ...targetState.cards };
    for (const [sourceId, card] of Object.entries(sourceState.cards)) {
        const targetId = targetIdBySymbol.get(sourceSymbolById.get(sourceId) ?? '');
        if (targetId)
            cards[targetId] = { ...card };
    }
    const transferredOrder = sourceState.nodeOrder.flatMap((sourceId) => {
        const targetId = targetIdBySymbol.get(sourceSymbolById.get(sourceId) ?? '');
        return targetId ? [targetId] : [];
    });
    const nodeOrder = [...transferredOrder];
    for (const targetId of targetState.nodeOrder) {
        if (!nodeOrder.includes(targetId))
            nodeOrder.push(targetId);
    }
    const outputNames = new Set(comfyNodeOutputs(target).map(comfySocketName).filter(Boolean));
    return {
        ...targetState,
        nodeOrder,
        cards,
        minimumColumnWidth: sourceState.minimumColumnWidth,
        gap: sourceState.gap,
        preview: {
            ...sourceState.preview,
            selectedOutput: sourceState.preview.selectedOutput && outputNames.has(sourceState.preview.selectedOutput)
                ? sourceState.preview.selectedOutput
                : null,
        },
    };
}
/** Index internal nodes by their durable Cube symbol. */
function indexNodesBySymbol(node) {
    const indexed = new Map();
    for (const internal of nativeGraphNodes(nativeNodeSubgraph(node))) {
        const symbol = isRecord(establishedComfyNodeProperties(internal))
            ? readString(establishedComfyNodeProperties(internal).sugarcubes_symbol)
            : '';
        if (!symbol)
            continue;
        if (indexed.has(symbol))
            throw new Error(`Cube node symbol '${symbol}' is duplicated.`);
        indexed.set(symbol, internal);
    }
    return indexed;
}
/** Read a trimmed stable identifier. */
function readString(value) {
    return typeof value === 'string' ? value.trim() : '';
}
