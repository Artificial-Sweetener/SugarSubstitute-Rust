import { WORKFLOW_SURFACE_COPY } from './WorkflowSurfaceCopy.js';
/**
 * The error behind a refused command, or null when there is none.
 *
 * A cancelled command was withdrawn. An unavailable canvas is away: its host has none to ask
 * while ComfyUI is stopped or restarting. The canvas announces its return, provisioning then
 * sends its whole plan again, and the shown surface and the mask appearance follow that plan.
 */
export function canvasRefusalError({ status, message }) {
    if (status === 'cancelled' || status === 'unavailable')
        return null;
    return new Error(message || WORKFLOW_SURFACE_COPY.surfaceSyncFailed);
}
