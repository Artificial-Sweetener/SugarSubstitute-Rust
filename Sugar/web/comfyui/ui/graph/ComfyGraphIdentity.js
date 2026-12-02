/** Read once at the point of use; a graph that is still loading may not have an identity yet. */
export function comfyGraphId(graph) {
    return graph.id;
}
/** Read the identity of a node's graph when the node may be detached. */
export function optionalComfyGraphId(graph) {
    return graph == null ? undefined : comfyGraphId(graph);
}
