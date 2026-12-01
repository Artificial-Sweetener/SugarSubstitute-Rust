import { isRecord } from '../types/common.js';
/** Missing or short native coordinates allow a transform fallback. A malformed pair rejects a hit. */
function nativeOffset(value) {
    if (!Array.isArray(value) || value.length < 2)
        return undefined;
    const point = [Number(value[0]), Number(value[1])];
    return point.every(Number.isFinite) ? point : null;
}
/** Cube drops and overlay chrome recheck the live method, then prepare the point for that call. */
export function checkedComfyCanvasOffset(canvas, point) {
    if (typeof canvas.convertCanvasToOffset !== 'function')
        return null;
    return nativeOffset(canvas.convertCanvasToOffset(point())) ?? null;
}
/** Embedded canvas hits use a single optional native call, preserving an invalid pair as null. */
export function optionalComfyCanvasOffset(canvas, point) {
    return nativeOffset(canvas.convertCanvasToOffset?.(point));
}
/** Read the current transform from a required renderer without caching its getter. */
export function comfyCanvasTransform(canvas) {
    return canvas.ds;
}
/** Read the optional native property once on the supplied canvas. */
export function attachedCanvasTransform(canvas) {
    return canvas?.ds;
}
/** These dynamic hosts test the first getter value and use the second on the original canvas. */
export function checkedCanvasTransform(canvas) {
    return isRecord(canvas?.ds) ? canvas.ds : null;
}
/** Drag and hit-test math use native number conversion with a neutral zoom for falsy values. */
export function comfyCanvasZoom(transform) {
    return Number(transform?.scale) || 1;
}
/** The drop-origin fallback accepts ordinary arrays and rereads a successful native getter. */
export function comfyDropOffset(canvas) {
    return Array.isArray(canvas.ds?.offset) ? canvas.ds.offset : [0, 0];
}
/** Normalize for native card drawing and restore a previously present scale on the live renderer. */
export function applyComfyRendererScale(canvas, options, scale) {
    if (canvas.ds && scale !== undefined && options.normalizeRendererScale === true)
        canvas.ds.scale = scale;
}
/** Active desktop adoption merges the saved view into the current native transform object. */
export function adoptComfyCanvasView(canvas, view) {
    if (isRecord(canvas.ds))
        Object.assign(canvas.ds, view);
}
/** Forward backdrop wheel zoom to the current native transform at the event's client coordinates. */
export function zoomComfyViewport(canvas, event) {
    const ds = attachedCanvasTransform(canvas);
    if (!ds || typeof ds.changeScale !== 'function' || !Number.isFinite(Number(ds.scale))) {
        return false;
    }
    const zoomSpeed = Number(canvas?.zoom_speed) || 1.1;
    const nextScale = Number(event.deltaY) < 0 ? Number(ds.scale) * zoomSpeed : Number(ds.scale) / zoomSpeed;
    ds.changeScale(nextScale, [Number(event.clientX) || 0, Number(event.clientY) || 0], false);
    return true;
}
/** Pan the historical mutable offset pair. Typed offset storage skips this operation. */
export function panComfyViewport(canvas, dx, dy) {
    const ds = attachedCanvasTransform(canvas);
    if (!ds ||
        !Array.isArray(ds.offset) ||
        ds.offset.length < 2 ||
        !Number.isFinite(Number(ds.scale)) ||
        Number(ds.scale) === 0) {
        return false;
    }
    ds.offset[0] = (ds.offset[0] ?? 0) + dx / Number(ds.scale);
    ds.offset[1] = (ds.offset[1] ?? 0) + dy / Number(ds.scale);
    return true;
}
