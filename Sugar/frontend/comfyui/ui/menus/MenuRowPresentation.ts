//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026  Artificial Sweetener and contributors
//
//    This program is free software: you can redistribute it and/or modify
//    it under the terms of the GNU Affero General Public License as published by
//    the Free Software Foundation, either version 3 of the License, or
//    (at your option) any later version.
//
//    This program is distributed in the hope that it will be useful,
//    but WITHOUT ANY WARRANTY; without even the implied warranty of
//    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
//    GNU Affero General Public License for more details.
//
//    You should have received a copy of the GNU Affero General Public License
//    along with this program.  If not, see <https://www.gnu.org/licenses/>.
/** Keep command hints and the corresponding row refresh identity together. */
import type { ContextMenuEntry } from './ContextMenu.js';
import { menuItemSlot } from './MenuControlRuntime.js';

/**
 * How one entry's row is built. Two entry lists built alike keep their rows: each row's label,
 * disabled state and check are updated in place and only the actions behind them change. An
 * entry with an inline field always rebuilds.
 */
export function menuRowPresentation(entry: ContextMenuEntry): string {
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
export function presentCommandHints(row: HTMLElement, entry: ContextMenuEntry): void {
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
