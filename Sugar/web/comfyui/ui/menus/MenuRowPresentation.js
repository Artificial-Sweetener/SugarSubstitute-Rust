import { menuItemSlot } from './MenuControlRuntime.js';
/**
 * How one entry's row is built. Two entry lists built alike keep their rows: each row's label,
 * disabled state and check are updated in place and only the actions behind them change. An
 * entry with an inline field always rebuilds.
 */
export function menuRowPresentation(entry) {
    return JSON.stringify([
        entry.separator ?? false,
        entry.section ? entry.label : false,
        entry.input ? true : false,
        entry.checked === undefined ? 'item' : (entry.selection ?? 'single'),
        entry.children ? true : false,
        entry.icon ? true : false,
        entry.reason,
        entry.shortcut,
        entry.attributes ?? null,
    ]);
}
/** Explain why a command is unavailable and expose its keyboard equivalent. */
export function presentCommandHints(row, entry) {
    if (entry.reason) {
        row.title = entry.reason;
        row.setAttribute('aria-description', entry.reason);
    }
    if (entry.shortcut) {
        row.setAttribute('aria-keyshortcuts', entry.shortcut);
        const hint = row.ownerDocument.createElement('span');
        hint.slot = menuItemSlot(row.ownerDocument, 'end');
        hint.setAttribute('aria-hidden', 'true');
        hint.dataset.scShortcut = entry.shortcut.replace('Control+', 'Ctrl+');
        row.append(hint);
    }
}
