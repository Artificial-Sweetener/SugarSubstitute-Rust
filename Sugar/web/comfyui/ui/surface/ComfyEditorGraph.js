/** Use the displayed nested graph before the root and read each host getter only as needed. */
export function displayedEditorGraph(canvas) {
    return canvas.subgraph ?? canvas.graph ?? null;
}
/** Reconcile root-only surfaces against the current canvas after host graph replacement. */
export function isInsideComfyEditor(app) {
    return !!app?.canvas?.graph && app.canvas.graph !== app.graph;
}
