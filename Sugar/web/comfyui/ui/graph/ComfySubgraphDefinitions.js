/** Read definitions held by the graph's native backing map. */
export function nativeSubgraphDefinitions(graph) {
    const definitions = graph?._subgraphs;
    return definitions instanceof Map ? definitions : null;
}
/** Restore widgets from the public registry when supplied, including an empty registry. */
export function registeredSubgraphDefinitions(graph) {
    const definitions = graph?.subgraphs ?? nativeSubgraphDefinitions(graph);
    return definitions instanceof Map ? definitions : null;
}
