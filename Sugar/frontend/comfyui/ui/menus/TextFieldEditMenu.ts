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
/** Give ordinary text fields SugarCubes' edit menu, in the browser's own editing engine. */
import { routeMenus, ownedMenuSurfaces } from './MenuDispatcher.js';
import {
  textCommands,
  type TextMenuAction,
} from '../../../sugarprompt/services/src/clipboard/text-commands.js';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu.js';
import { SystemClipboard } from '../core/SystemClipboard.js';
import type { HostDescriptionSource } from '../core/embedded/HostDescriptionState.js';
import { HOST_CAPABILITIES } from '../core/embedded/PanelRuntime.js';

/** A text field the browser edits itself: a textarea or a text-like input. */
export type PlainTextField = HTMLInputElement | HTMLTextAreaElement;

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number']);

/** Marks a control that answers its own field's right-click; its fields keep that menu. */
export const FIELD_MENU_OWNER = 'data-sc-field-menu';

/** The plain text field an event landed in, by element type alone. */
export function plainTextField(target: EventTarget | null): PlainTextField | null {
  if (!(target instanceof Element)) return null;
  const field = target.closest('textarea, input');
  if (field instanceof HTMLTextAreaElement) return field;
  if (field instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(field.type)) return field;
  return null;
}

/**
 * Undo, Redo, Cut, Copy, Paste and Select all for one plain field. Every command runs through the
 * field's own selection and undo history, so Ctrl+Z undoes a menu Paste and the page sees the
 * same input events as when someone types.
 */
export function textFieldEditEntries(
  field: PlainTextField,
  clipboard: SystemClipboard,
  report: (error: unknown) => void,
): ContextMenuEntry[] {
  const document = field.ownerDocument;
  const { selectionStart: start, selectionEnd: end, selectionDirection: direction, value } = field;
  const type = field.type;
  const selection = start !== null && end !== null && start !== end;
  const editable = !field.readOnly && !field.disabled;
  const history = (action: string): boolean =>
    !document.queryCommandEnabled ||
    document.activeElement !== field ||
    document.queryCommandEnabled(action);
  const items = textCommands({
    prompt: false,
    selected: selection,
    editable,
    composing: composing.has(field),
    hasText: !!value,
    private: type === 'password',
    undo: history('undo'),
    redo: history('redo'),
    clipboard: clipboard.textCapabilities(),
  });
  const current = (): boolean =>
    field.isConnected &&
    !field.disabled &&
    !composing.has(field) &&
    field.value === value &&
    field.type === type &&
    field.readOnly === !editable &&
    field.selectionStart === start &&
    field.selectionEnd === end &&
    field.selectionDirection === direction;
  const run = async (action: TextMenuAction): Promise<void> => {
    if (!current()) return;
    field.focus({ preventScroll: true });
    if (!current() || document.activeElement !== field) return;
    if (action === 'select-all') {
      field.select();
      return;
    }
    if (action === 'cut' || action === 'copy') {
      if (start === null || end === null || type === 'password') return;
      await clipboard.writeText(value.slice(start, end));
      if (action === 'copy') return;
    }
    const text = action === 'paste' ? await clipboard.readText() : undefined;
    if (!current() || document.activeElement !== field || field.readOnly) return;
    // Browser editing commands preserve native history and dispatch the field's input event.
    const command = action === 'paste' ? 'insertText' : action === 'cut' ? 'delete' : action;
    if (!document.execCommand(command, false, text))
      throw new Error('The browser declined the text command.');
  };
  return items.map((item) => {
    if (item.kind === 'separator') return { label: '', separator: true };
    const { label, shortcut } = item;
    if (item.kind === 'disabled') return { label, shortcut, disabled: true, reason: item.title };
    return {
      label,
      shortcut,
      select: () => {
        void run(item.action).catch(report);
      },
    };
  });
}

const composing = new WeakSet<PlainTextField>();

/**
 * Own the right-click menu of plain text fields. In a host that declares
 * `editing.text-menus`, every text field takes it, the host application's own included; anywhere
 * else only fields on SugarCubes' own surfaces do, and the browser keeps every other field.
 * Controls marked with {@link FIELD_MENU_OWNER} keep their own menu.
 */
export class TextFieldEditMenu {
  readonly #menu: ContextMenu;
  readonly #clipboard: SystemClipboard;
  #active = false;
  #releaseMenu?: () => void;
  #releaseBackground?: () => void;

  /** Bind one document, the host's declaration and the failure boundary. */
  constructor(
    private readonly document: Document,
    private readonly host: HostDescriptionSource,
    private readonly report: (error: unknown) => void,
  ) {
    this.#menu = new ContextMenu(document);
    this.#clipboard = new SystemClipboard(document);
  }

  /** Start answering right-clicks on text fields. */
  setup(): void {
    if (this.#active) return;
    this.#active = true;
    this.document.addEventListener('compositionstart', this.#composition, true);
    this.document.addEventListener('compositionend', this.#composition, true);
    this.#releaseMenu = routeMenus(this.document, 'field', this.#open);
    this.#releaseBackground = routeMenus(this.document, 'background', (event, element) => {
      if (element.closest(ownedMenuSurfaces)) event.preventDefault();
    });
  }

  /** Stop answering and close an open menu. */
  dispose(): void {
    this.#active = false;
    this.document.removeEventListener('compositionstart', this.#composition, true);
    this.document.removeEventListener('compositionend', this.#composition, true);
    this.#releaseMenu?.();
    this.#releaseBackground?.();
    this.#menu.close();
  }

  readonly #composition = (event: CompositionEvent): void => {
    const field = plainTextField(event.target);
    if (!field) return;
    if (event.type === 'compositionstart') composing.add(field);
    else composing.delete(field);
  };

  readonly #open = (event: MouseEvent): void => {
    if (event.defaultPrevented) return;
    const field = plainTextField(event.target);
    if (!field || field.closest(`[${FIELD_MENU_OWNER}]`)) return;
    const everywhere = this.host.read()?.declares(HOST_CAPABILITIES.textMenus) === true;
    if (!everywhere && !field.closest(ownedMenuSurfaces)) return;
    event.preventDefault();
    event.stopPropagation();
    this.#menu.open({
      label: 'Text actions',
      entries: textFieldEditEntries(field, this.#clipboard, this.report),
      anchor: { kind: 'pointer', x: event.clientX, y: event.clientY },
      trigger: field,
    });
  };
}
