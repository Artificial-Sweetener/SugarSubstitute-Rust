/** Preserve the host's live array, re-reading it after validating the native getter. */
export function nativeNodePreviewImages(node) {
    return Array.isArray(node.imgs) ? node.imgs : [];
}
/** Detect native card media that must retain Comfy's authored preview allocation. */
export function hasNativePreviewMedia(node) {
    const imgs = Reflect.get(node, 'imgs');
    const animatedImages = Reflect.get(node, 'animatedImages');
    return ((Array.isArray(imgs) && imgs.length > 0) ||
        (Array.isArray(animatedImages) && animatedImages.length > 0));
}
/** Temporarily suppress native preview drawing, restoring inherited and owned properties. */
export function withHiddenNodePreviewMedia(node, draw) {
    const keys = ['imgs', 'animatedImages'];
    const remembered = keys.map((key) => {
        const hidden = [];
        const entry = { key, value: Reflect.get(node, key), owned: Object.hasOwn(node, key), hidden };
        Reflect.set(node, key, hidden);
        return entry;
    });
    try {
        return draw();
    }
    finally {
        for (const { key, value, owned, hidden } of remembered) {
            // Media the host assigned during the draw is newer than what was remembered and stays.
            if (Reflect.get(node, key) !== hidden)
                continue;
            Reflect.set(node, key, value);
            if (!owned)
                Reflect.deleteProperty(node, key);
        }
    }
}
