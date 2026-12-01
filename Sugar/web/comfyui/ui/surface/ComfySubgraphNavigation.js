/** Retain the graph runtime's startup binding or resolve the current method for one user action. */
export function bindComfySubgraphOpener(canvas, lifetime) {
    const available = canvas?.openSubgraph;
    if (!canvas || typeof available !== 'function')
        return undefined;
    // Startup historically checks the accessor, then captures its current value. A click samples it once.
    const open = lifetime === 'runtime' ? canvas.openSubgraph : available;
    if (!open)
        return undefined;
    return (graph, sourceNode) => {
        open.call(canvas, graph, sourceNode);
    };
}
