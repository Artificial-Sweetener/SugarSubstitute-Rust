/** Native relation projection can run before a document is ready. */
export function optionalComfyGraphSnapshot(graph) {
    return graph?.serialize?.();
}
/** A direct queue request requires serialization before assembling its stack and payload. */
export function requireComfyGraphSerializer(graph) {
    const serialize = graph.serialize;
    if (typeof serialize !== 'function')
        throw new TypeError('The active Comfy graph cannot be serialized.');
    return () => serialize.call(graph);
}
