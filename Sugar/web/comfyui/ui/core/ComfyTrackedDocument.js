/** Read the current graph from the required native tracker, preserving object identity. */
export function comfyTrackedGraph(tracker) {
    return tracker.activeState;
}
/** Replace the graph object without modifying the original document used for dirty comparison. */
export function setComfyTrackedGraph(tracker, graph) {
    tracker.activeState = graph;
}
/** Read the baseline used by Comfy's dirty comparison. */
export function comfyTrackedBaseline(tracker) {
    return tracker?.initialState;
}
/** Set the saved baseline after restoring the tab's current document. */
export function setComfyTrackedBaseline(tracker, baseline) {
    tracker.initialState = baseline;
}
/** Read the inactive tab's stored viewport without accessing the active canvas. */
export function comfyTrackedViewport(tracker) {
    return tracker?.ds;
}
/** Restore an inactive tab's graph and its stored viewport in native assignment order. */
export function restoreInactiveComfyDocument(tracker, graph, view) {
    setComfyTrackedGraph(tracker, graph);
    tracker.ds = view;
}
