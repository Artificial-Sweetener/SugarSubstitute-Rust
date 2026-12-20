/** Read the unmodified foreground color for the dirty snapshot. */
export function comfyGroupColor(group) {
    return group.color;
}
/** Read the unmodified background color for the dirty snapshot. */
export function comfyGroupBackground(group) {
    return group.bgcolor;
}
/** Pass the native flags to the snapshot sanitizer. */
export function comfyGroupFlags(group) {
    return group.flags;
}
/** Read the optional group font size before the renderer applies its minimum. */
export function comfyGroupFontSize(group) {
    return group?.font_size;
}
/** Prefer trimmed foreground text, then background text, for the title. */
export function comfyGroupTitleColor(group) {
    const color = typeof group?.color === 'string' ? group.color.trim() : '';
    if (color)
        return color;
    return typeof group?.bgcolor === 'string' ? group.bgcolor.trim() : '';
}
/** Read the configured group font family at draw time. */
export function comfyGroupFont(liteGraph) {
    return typeof liteGraph?.GROUP_FONT === 'string' ? liteGraph.GROUP_FONT.trim() : '';
}
/** Resolve the current constructor for both padding and draw hook ownership. */
export function comfyGroupConstructor(liteGraph) {
    return liteGraph?.LGraphGroup;
}
