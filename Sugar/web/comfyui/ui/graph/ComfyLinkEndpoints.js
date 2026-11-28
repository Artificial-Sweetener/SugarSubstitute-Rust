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
