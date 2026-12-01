/** Read the exact native spelling used for wiring, workflow identity and presentation. */
export function comfySocketName(socket) {
    return socket.name;
}
/** A sparse lookup can miss while the native node is being restored. */
export function optionalComfySocketName(socket) {
    return socket?.name;
}
/** Keep the original second read for version-boundary matching, including dynamic getters. */
export function comfyVersionSocketName(socket) {
    return typeof socket.name === 'string' ? socket.name : '';
}
/** Synchronize a published output only when its current name differs. */
export function synchronizeComfySocketName(socket, name) {
    if (socket.name === name)
        return false;
    socket.name = name;
    return true;
}
function nonblank(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}
function labelOrOrdinal(label, direction, index) {
    return nonblank(label) ?? `${direction}.${String(index)}`;
}
/** Prompt endpoint traversal snapshots both native fields before choosing the leaf name. */
export function comfyLeafInputName(input, index) {
    const name = input.name;
    const label = input.label;
    return nonblank(name) ?? labelOrOrdinal(label, 'input', index);
}
/** Proximity matching consults the current label only when the socket has no usable name. */
export function comfyProximitySocketName(slot, index, direction) {
    return nonblank(slot.name) ?? labelOrOrdinal(slot.label, direction, index);
}
/** Prompt role inference preserves an explicit empty socket name and raw label text. */
export function comfyPromptRoleInputText(input) {
    return input.name ?? input.label ?? '';
}
