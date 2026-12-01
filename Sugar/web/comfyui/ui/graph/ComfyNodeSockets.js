/** Read the live ordered input slots, preserving the host's declared collection shape. */
export function comfyNodeInputs(node) {
    return node.inputs;
}
/** Read the live ordered output slots, including an absent or replaced collection. */
export function comfyNodeOutputs(node) {
    return node.outputs;
}
/** Resolve input slots after a node lookup that may miss. */
export function optionalComfyNodeInputs(node) {
    return node?.inputs;
}
/** Resolve output slots after a node lookup that may miss. */
export function optionalComfyNodeOutputs(node) {
    return node?.outputs;
}
/** Validate native inputs before a consumer reads the live getter again. */
export function hasComfyNodeInputs(node) {
    return Array.isArray(comfyNodeInputs(node));
}
/** Validate native outputs before a consumer reads the live getter again. */
export function hasComfyNodeOutputs(node) {
    return Array.isArray(comfyNodeOutputs(node));
}
/** A live connectable node exposes inputs before outputs. Stop at the first unusable list. */
export function hasComfyNodeSockets(node) {
    return hasComfyNodeInputs(node) && hasComfyNodeOutputs(node);
}
/** An unsupported input collection supplies an empty array. Read a valid getter again for its current slots. */
export function checkedComfyNodeInputs(node) {
    return hasComfyNodeInputs(node) ? comfyNodeInputs(node) : [];
}
/** A native virtual override node starts with two fresh socket lists assigned in order. */
export function clearComfyNodeSockets(node) {
    node.inputs = [];
    node.outputs = [];
}
