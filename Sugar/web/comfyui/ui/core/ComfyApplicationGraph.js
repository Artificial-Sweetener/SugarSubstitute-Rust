import { isRecord } from '../types/common.js';
/** Read the live root at the point of use, including when the host has no root. */
export function comfyApplicationRootGraph(app) {
    return app.rootGraph;
}
/** Read the stored graph after checking the application supplied by a live integration. */
export function graphFromComfyApplicationRecord(readApp) {
    // The integration can replace its application between the record check and graph access.
    return isRecord(readApp()) ? readApp().graph : null;
}
/** Layout, debug views and Flavor projection treat every falsy application graph as absent. */
export function availableComfyApplicationGraph(app) {
    return app?.graph || null;
}
/** Import and masonry preserve any application graph value other than null or undefined. */
export function nullableComfyApplicationGraph(app) {
    return app?.graph ?? null;
}
/** Closing a workflow checks its explicit document root and re-reads it before serialization. */
export function checkedComfyDocumentRoot(app) {
    return isRecord(comfyApplicationRootGraph(app)) ? comfyApplicationRootGraph(app) : app.graph;
}
/** Thumbnail traversal consults the legacy graph only when the explicit document root is absent. */
export function comfyDocumentRootOrGraph(app) {
    return comfyApplicationRootGraph(app) ?? app.graph;
}
/** Read the root currently installed on the application, preserving an absent graph. */
export function optionalComfyApplicationGraph(app) {
    return app?.graph;
}
