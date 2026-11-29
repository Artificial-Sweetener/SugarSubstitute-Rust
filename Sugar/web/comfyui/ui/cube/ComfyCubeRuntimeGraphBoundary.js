import { hasNativeGraphNodes } from '../graph/GraphQuery.js';
import { isRecord } from '../types/common.js';
/** Validate the node surface required by native Cube graph construction. */
export function isNativeGraphNode(value) {
    if (!isRecord(value))
        return false;
    value.properties = isRecord(value.properties) ? value.properties : {};
    return (isNumericVector(value.pos) &&
        isNumericVector(value.size) &&
        Array.isArray(value.inputs) &&
        Array.isArray(value.outputs) &&
        typeof value.connect === 'function');
}
/** Validate the Comfy subgraph API used by Cube assembly and serialization. */
export function isNativeCubeSubgraph(value) {
    return (isRecord(value) &&
        typeof value.id === 'string' &&
        typeof value.name === 'string' &&
        hasNativeGraphNodes(value) &&
        Array.isArray(value.inputs) &&
        Array.isArray(value.outputs) &&
        isRecord(value.inputNode) &&
        isRecord(value.outputNode) &&
        typeof value.add === 'function' &&
        typeof value.remove === 'function' &&
        typeof value.addInput === 'function' &&
        typeof value.addOutput === 'function' &&
        typeof value.configure === 'function');
}
/** Require Comfy's native definition map and lifecycle hook surface. */
export function requireRuntimeGraph(graph) {
    if (!(graph.subgraphs instanceof Map)) {
        throw new TypeError('LGraph.subgraphs is unavailable.');
    }
    return graph;
}
/** Accept LiteGraph's array and typed-array geometry vectors. */
export function isNumericVector(value) {
    return Array.isArray(value) || value instanceof Float32Array || value instanceof Float64Array;
}
/** Require the exact host capabilities used by the Nodes 1.0 Cube node face. */
export function requireLiteGraphCubeNodeCanvas(canvas) {
    if (!(canvas.canvas instanceof HTMLCanvasElement) ||
        typeof canvas.drawNode !== 'function' ||
        typeof canvas.processWidgetClick !== 'function' ||
        !isNumericVector(canvas.graph_mouse)) {
        throw new TypeError('Comfy Nodes 1.0 Cube-node integration is unavailable.');
    }
    return canvas;
}
/** Validate a native node capable of owning one restored graph connection. */
export function isConnectableNode(value) {
    return (isRecord(value) &&
        Array.isArray(value.inputs) &&
        Array.isArray(value.outputs) &&
        typeof value.connect === 'function');
}
