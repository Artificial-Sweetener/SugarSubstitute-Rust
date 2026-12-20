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
/** Validate the current factory and reserve the new identity for rollback before dispatch. */
export function registerNativeCubeCopy(graph, prepare, createId, created) {
    const registry = Reflect.get(graph, 'subgraphs');
    if (!(registry instanceof Map) || typeof Reflect.get(graph, 'createSubgraph') !== 'function')
        throw new TypeError('Comfy native definition isolation is unavailable for copied Cubes.');
    const data = prepare();
    const id = createId().trim();
    const create = Reflect.get(graph, 'createSubgraph');
    if (typeof create !== 'function' || Reflect.get(graph, 'subgraphs') !== registry)
        throw new TypeError('Comfy definition registration changed while preparing a copy.');
    if (!id || registry.has(id))
        throw new Error('Copied Cube definition identity is unavailable.');
    data.id = id;
    created.push(id);
    const definition = create.call(graph, data);
    return { definition, data, id };
}
