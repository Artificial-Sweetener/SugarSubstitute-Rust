/** Retain the current method and receiver until installation, including the host's raw teardown value. */
export function captureComfyStoreSubscription(store) {
    const subscribe = store.$subscribe;
    if (typeof subscribe !== 'function')
        return null;
    return (listener, flush) => subscribe.call(store, listener, { detached: true, flush });
}
