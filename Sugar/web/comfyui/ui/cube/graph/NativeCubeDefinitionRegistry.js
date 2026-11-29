/** Remove a stale catalog type with the callable supplied by the current registry. */
export function unregisterNativePickerType(registry, type) {
    const unregister = registry?.unregisterNodeType;
    if (typeof unregister === 'function')
        unregister.call(registry, type);
}
/** Remove an allocated native definition and its registered node type together. */
export function discardNativeCubeDefinition(graph, liteGraph, id) {
    graph.subgraphs.delete(id);
    if (typeof liteGraph.unregisterNodeType === 'function')
        liteGraph.unregisterNodeType.call(liteGraph, id);
}
