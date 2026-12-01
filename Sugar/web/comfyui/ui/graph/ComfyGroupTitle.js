const groupState = new WeakMap();
function trimmed(value) {
    return typeof value === 'string' ? value.trim() : '';
}
/** Read the display title from the live accessor after validating its current shape. */
export function groupDisplayTitle(group) {
    return typeof group?.title === 'string' ? group.title.trim() : '';
}
/** Preserve authored whitespace when recording a dirty-state snapshot. */
export function snapshotGroupTitle(group) {
    return typeof group.title === 'string' ? group.title : '';
}
/** Notify the native setter when the stored spelling differs. */
export function assignGroupTitle(group, value) {
    if (group.title !== value)
        group.title = value;
}
function ensureState(group) {
    let state = groupState.get(group);
    if (!state) {
        state = { current: trimmed(group.title), mute: false, onChange: null };
        groupState.set(group, state);
    }
    return state;
}
/**
 * Ensure group title watcher.
 */
export function ensureGroupTitleWatcher(group, onChange) {
    if (!group || group.__sugarcubes_title_watch) {
        return;
    }
    const state = ensureState(group);
    state.current = trimmed(group.title);
    state.onChange = onChange;
    Object.defineProperty(group, 'title', {
        get() {
            return state.current;
        },
        set(value) {
            const next = trimmed(value);
            const prev = state.current;
            state.current = next;
            if (!state.mute && prev !== next) {
                state.onChange?.(group, next, prev);
            }
        },
        enumerable: true,
        configurable: true,
    });
    group.__sugarcubes_title_watch = true;
}
/** Apply a normalized alias without feeding it back to the rename listener. */
export function syncGroupTitle(group, value) {
    if (trimmed(group.title) === value)
        return false;
    const state = groupState.get(group);
    if (state)
        state.mute = true;
    group.title = value;
    if (state)
        state.mute = false;
    return true;
}
/** Hide the native label during painting and restore its original property descriptor. */
export function withHiddenGroupTitle(group, draw) {
    const titleDescriptor = Object.getOwnPropertyDescriptor(group, 'title');
    try {
        Object.defineProperty(group, 'title', {
            value: '',
            writable: true,
            enumerable: titleDescriptor?.enumerable ?? true,
            configurable: true,
        });
        draw();
    }
    finally {
        if (titleDescriptor) {
            Object.defineProperty(group, 'title', titleDescriptor);
        }
        else {
            delete group.title;
        }
    }
}
