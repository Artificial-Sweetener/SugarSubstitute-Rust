/** Return the ID of the supplied native node or serialized node in its original representation. */
export function comfyNodeId(node) {
    return node.id;
}
/** Preserve optional traversal when the host has no corresponding node. */
export function optionalComfyNodeId(node) {
    return node?.id;
}
/** Authoring distinguishes absent IDs from inherited and deliberately empty ID properties. */
export function hasComfyNodeIdProperty(node) {
    return 'id' in node;
}
/** Narrow a known graph node while allowing the subsequent ID read to observe a replacement. */
export function hasComfyNodeId(node) {
    return comfyNodeId(node) != null;
}
/** String keys on mounted cards read once and use the empty string for a missing ID. */
export function comfyNodeIdText(node) {
    return String(comfyNodeId(node) ?? '');
}
/** Layout metadata accepts a missing node and re-reads a present ID before converting it. */
export function liveNodeIdText(node) {
    return node != null && hasComfyNodeId(node) ? String(comfyNodeId(node)) : '';
}
/** Assign the graph-local ID through the native setter during creation or cloning. */
export function setComfyNodeId(node, id) {
    node.id = id;
}
