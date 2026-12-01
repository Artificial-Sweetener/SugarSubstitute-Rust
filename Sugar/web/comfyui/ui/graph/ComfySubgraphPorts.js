/** Read a boundary definition shared by serialization, preview captions and workflow bindings. */
export function comfySubgraphPortName(port) {
    return port.name;
}
/** Thumbnail labels reread a string-valued definition when constructing the breadcrumb. */
export function hasTextComfySubgraphPortName(port) {
    return typeof port.name === 'string';
}
/** A Cube output may exist on just one side of a partially constructed boundary. */
export function optionalComfySubgraphPortName(port) {
    return port?.name;
}
/** A missing native data type allows the enclosing node to supply its live type. */
export function optionalComfySubgraphPortType(port) {
    return port?.type;
}
/** Synchronize the stored boundary before updating the enclosing node socket. */
export function synchronizeComfySubgraphPortName(port, name) {
    if (port.name === name)
        return false;
    port.name = name;
    return true;
}
/** Retain input definitions, their order and the current host collection identity. */
export function comfySubgraphInputs(graph) {
    return graph.inputs;
}
/** Read output definitions independently of the connections on the enclosing node. */
export function comfySubgraphOutputs(graph) {
    return graph.outputs;
}
/** Check only the current graph's input collection. */
export function hasComfySubgraphInputs(graph) {
    return Array.isArray(comfySubgraphInputs(graph));
}
/** Check only the current graph's output collection. */
export function hasComfySubgraphOutputs(graph) {
    return Array.isArray(comfySubgraphOutputs(graph));
}
/** Test both collections on an already acquired graph in native access order. */
export function hasComfySubgraphPorts(graph) {
    return hasComfySubgraphInputs(graph) && hasComfySubgraphOutputs(graph);
}
