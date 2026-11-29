function capture(graph, name, previous) {
    return {
        previous,
        install(callback) {
            graph[name] = callback;
        },
        restoreIfCurrent(callback) {
            if (graph[name] === callback)
                graph[name] = previous;
        },
    };
}
/** Older Cube configuration callbacks restore a missing host hook as null. */
export function captureCubeGraphConfigure(graph) {
    return capture(graph, 'onConfigure', graph.onConfigure ?? null);
}
/** Older Cube serialization callbacks restore a missing host hook as null. */
export function captureCubeGraphSerialize(graph) {
    return capture(graph, 'onSerialize', graph.onSerialize ?? null);
}
/** A projected Overrides card retains the exact raw value, including undefined and non-callables. */
export function captureOverrideGraphSerialize(graph) {
    return capture(graph, 'onSerialize', graph.onSerialize);
}
