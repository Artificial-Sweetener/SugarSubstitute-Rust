/** Retain the current method and receiver until installation, including the host's raw teardown value. */
export function captureComfyStoreSubscription(store, scope = 'tree') {
    const subscribe = store.$subscribe;
    if (typeof subscribe !== 'function')
        return null;
    return (listener, flush) => {
        const options = { detached: true, flush };
        return subscribe.call(store, listener, scope === 'top-level' ? { ...options, deep: 1 } : options);
    };
}
