/** Probe insertion first. A missing insertion method leaves the removal getter untouched. */
export function hasNativeGraphTopology(graph) {
    return typeof graph.add === 'function' && typeof graph.remove === 'function';
}
