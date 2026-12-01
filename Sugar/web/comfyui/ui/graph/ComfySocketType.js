/** Required slots retain the native error when a collection contains a missing entry. */
export function comfySocketType(socket) {
    return socket.type;
}
/** An index lookup may miss on a sparse or changing native collection. */
export function optionalComfySocketType(socket) {
    return socket?.type;
}
/** Resource projection validates the live value, then reads the current text. */
export function comfyStringSocketType(socket) {
    return typeof socket.type === 'string' ? socket.type : null;
}
/** Association and relation matching uppercase the second read without trimming it. */
export function uppercaseComfySocketType(socket) {
    return typeof socket.type === 'string' ? socket.type.toUpperCase() : null;
}
