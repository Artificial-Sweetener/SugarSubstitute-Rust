/** Read the singular link without coalescing a present null or malformed ID. */
export function comfySocketLink(socket) {
    return socket.link;
}
/** A detached, sparse or missing socket has no singular link. */
export function optionalComfySocketLink(socket) {
    return socket?.link;
}
/** Version replacement and projected widgets test the singular link once before resolving the current ID. */
export function hasCurrentComfySocketLink(socket) {
    return socket.link != null;
}
/** Let model traversal distinguish an absent socket or ID before checking the current ID for null. */
export function hasDefinedComfySocketLink(socket) {
    return socket?.link !== undefined;
}
/** Preserve both strict comparisons and the subsequent read by a connected-input consumer. */
export function hasComfySocketLink(socket) {
    return socket.link !== null && socket.link !== undefined;
}
/** Read the stored collection without normalizing the caller's fallback. */
export function comfySocketLinks(socket) {
    return socket.links;
}
/** Validate a saved or live socket's collection before rereading it. */
export function hasComfySocketLinkArray(socket) {
    return Array.isArray(socket.links);
}
/** Projection uses the plural IDs first and appends a present singular ID, including duplicates. */
export function allComfySocketLinkIds(socket) {
    return [...(socket.links ?? []), ...(hasComfySocketLink(socket) ? [socket.link] : [])];
}
/** Reconstruct output links from the singular historical form only when the plural collection is not an array. */
export function preferredComfyOutputLinkIds(output) {
    return Array.isArray(output?.links) ? output.links : output?.link != null ? [output.link] : [];
}
/** A legacy node clone clears its singular input when the subgraph no longer retains that link. */
export function clearComfySocketLink(socket) {
    socket.link = null;
}
/** A copied legacy output retains its filtered collection or records an explicit null. */
export function setComfySocketLinks(socket, links) {
    socket.links = links;
}
