/** Prefer the native origin ID, falling back to the older origin property only when nullish. */
export function comfyLinkOriginId(link) {
    return canonicalLinkOriginId(link) ?? link.origin;
}
/** Read the target independently so origin-only traversal never evaluates its getter. */
export function comfyLinkTargetId(link) {
    return canonicalLinkTargetId(link) ?? link.target;
}
/** Read the canonical field alone for native widgets and serialized workflow records. */
export function canonicalLinkOriginId(link) {
    return link.origin_id;
}
/** Preserve the missing target on canonical-only contracts even when an alias exists. */
export function canonicalLinkTargetId(link) {
    return link.target_id;
}
/** Update the canonical origin on a reconstructed link or cloned workflow record. */
export function setCanonicalLinkOriginId(link, value) {
    link.origin_id = value;
}
/** Update the canonical target without modifying an older alias alongside it. */
export function setCanonicalLinkTargetId(link, value) {
    link.target_id = value;
}
/** Read the current origin socket index without coercing a missing or malformed value. */
export function comfyLinkOriginSlot(link) {
    return link.origin_slot;
}
/** Narrow a live socket index while leaving the caller's subsequent read observable. */
export function hasNumericLinkOriginSlot(link, accepts) {
    const slot = comfyLinkOriginSlot(link);
    return typeof slot === 'number' && (accepts === undefined || accepts(slot));
}
/** Assign the origin socket on a reconstructed host link without touching its other endpoint. */
export function setComfyLinkOriginSlot(link, slot) {
    link.origin_slot = slot;
}
/** Read the current target socket index without coercing a missing or malformed value. */
export function comfyLinkTargetSlot(link) {
    return link.target_slot;
}
/** Narrow a live socket index while leaving the caller's subsequent read observable. */
export function hasNumericLinkTargetSlot(link, accepts) {
    const slot = comfyLinkTargetSlot(link);
    return typeof slot === 'number' && (accepts === undefined || accepts(slot));
}
/** Assign the target socket on a reconstructed host link without touching its other endpoint. */
export function setComfyLinkTargetSlot(link, slot) {
    link.target_slot = slot;
}
/** Keep a link's native ID untouched so each lookup can apply its own equality policy. */
export function comfyLinkId(link) {
    return link.id;
}
/** Preserve socket getter order when filling a missing type on the local reconstruction. */
export function supplyComfyLinkType(link, read) {
    if (!link.type && read())
        link.type = read();
}
