/** Coerce both live coordinates in order and reject a point if either axis is nonfinite. */
export function comfyCanvasEventPoint(event) {
    const adjusted = event;
    const point = [Number(adjusted.canvasX), Number(adjusted.canvasY)];
    return point.every(Number.isFinite) ? point : null;
}
/** Add the coordinates Comfy's CanvasPointerEvent consumers expect. */
export function writeComfyCanvasCoordinates(event, x, y) {
    Object.defineProperties(event, {
        canvasX: { configurable: true, value: x },
        canvasY: { configurable: true, value: y },
    });
}
