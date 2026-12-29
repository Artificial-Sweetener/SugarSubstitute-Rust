import { collectGraphLinks, nativeGraphNodes } from '../../graph/GraphQuery.js';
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
/**
 * Complete a definition ComfyUI just created from serialized data.
 *
 * ComfyUI 0.29 registers the definition empty and leaves its content to the caller. Later versions
 * create the content themselves and give a link another number when a graph of the workflow already
 * uses its own. Configuring such a definition again would ask for the used numbers, and ComfyUI
 * refuses every link whose number is taken.
 */
export function completeNativeCubeDefinition(definition, data) {
    const stated = [data.nodes, data.links].some((items) => Array.isArray(items) && items.length > 0);
    if (!stated || nativeGraphNodes(definition).length > 0)
        return;
    if (collectGraphLinks(definition).length === 0)
        definition.configure(data);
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
