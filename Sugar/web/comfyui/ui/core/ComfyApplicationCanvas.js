import { isRecord } from '../types/common.js';
/** Read only the root graph candidate, allowing viewport pickers to evaluate their remaining candidates. */
function comfyRootGraphCanvas(app) {
    return app?.graph?.canvas;
}
/** Prefer the installed application canvas and consult its root graph only when needed. */
export function currentComfyApplicationCanvas(app) {
    return app?.canvas ?? comfyRootGraphCanvas(app) ?? null;
}
/** Read the property once so a later host replacement is visible to the next call. */
export function storedComfyApplicationCanvas(app) {
    return app.canvas;
}
/** Probe before the caller's next read, which can observe a replacement canvas. */
export function hasComfyApplicationCanvasRecord(app) {
    return isRecord(app.canvas);
}
/** Use the current canvas after validation, or create the feature's missing value on demand. */
export function checkedComfyApplicationCanvasOr(app, missing) {
    return isRecord(app) && hasComfyApplicationCanvasRecord(app)
        ? storedComfyApplicationCanvas(app)
        : missing();
}
/** Read every candidate in host order before choosing the first object for backdrop navigation. */
export function resolveComfyViewportCanvas(adapter) {
    const windowRef = adapter?.getWindow?.() || (typeof window !== 'undefined' ? window : null);
    const windowApp = isRecord(windowRef?.app) ? windowRef.app : null;
    const app = adapter?.getApp?.() || windowApp;
    const windowCanvasHost = isRecord(windowRef?.LGraphCanvas) ? windowRef.LGraphCanvas : {};
    const globalRecord = isRecord(globalThis) ? globalThis : {};
    const globalCanvasHost = isRecord(globalRecord.LGraphCanvas) ? globalRecord.LGraphCanvas : {};
    const candidates = [
        adapter?.getCanvas?.(),
        app?.canvas,
        comfyRootGraphCanvas(app),
        windowCanvasHost.active_canvas,
        globalCanvasHost.active_canvas,
    ];
    return (candidates.find((candidate) => isRecord(candidate)) ?? null);
}
/** Read just the application's editor canvas, preserving an absent canvas during setup. */
export function optionalComfyApplicationCanvas(app) {
    return app?.canvas;
}
