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
/** Present SugarPrompt's prepared actions through the shared SugarCubes context menu owner. */
import { menuSurface } from '../../menus/MenuDispatcher.js';
import { ContextMenu } from '../../menus/ContextMenu.js';
import type { ContextMenuEntry } from '../../menus/ContextMenu.js';
import type { ContextMenu as PromptMenu } from '../../../../sugarprompt/editor/src/context-menu-state.js';
import type { ContextMenuItem } from '../../../../sugarprompt/editor/src/context-menu-contracts.js';
import type { PromptMenuPresentation } from '../../../../sugarprompt/editor/src/menu-presentation.js';

/** Native action identities remain captured while shared controls own all popup interaction. */
export class SugarPromptMenu implements PromptMenuPresentation {
  readonly #menu: ContextMenu;
  readonly #root: HTMLElement;
  #publication: object | null = null;
  #running = 0;

  /**
   * Bind focus return and observable command failures to one editor lifetime. `loraMenu` gives
   * the rows about the LoRA whose banner the menu opened on, the same ones every model surface
   * shows. `presented` hears each time the menu opens and closes.
   */
  constructor(
    root: HTMLElement,
    private readonly failed: (cause: unknown, detail: string) => void,
    private readonly loraMenu: (backendValue: string) => readonly ContextMenuEntry[],
    private readonly presented: (open: boolean) => void = () => undefined,
    private readonly loraFilter: () => ContextMenuEntry | null = () => null,
    private readonly surface: HTMLElement = root,
    private readonly anchor: (x: number, y: number) => void = () => undefined,
  ) {
    this.#root = root;
    this.#menu = new ContextMenu(root.ownerDocument);
  }

  /** Include the editor padding and gutter without capturing child text controls. */
  bind(
    open: (event: MouseEvent, root: HTMLElement, keyboard?: KeyboardEvent) => boolean,
  ): () => void {
    return menuSurface(this.surface, (event, root, key) => {
      if (
        event.target instanceof Element &&
        event.target.closest('input,textarea,button,.cm-tooltip')
      )
        return;
      if (open(event, root, key)) event.preventDefault();
    });
  }

  /** Map literal domain entries without changing source or reconstructing commands. */
  show(
    menu: PromptMenu,
    activate: (item: ContextMenuItem) => Promise<boolean>,
    dismiss: () => void,
  ): void {
    this.anchor(menu.anchor.left, menu.anchor.bottom);
    const publication = {};
    this.#publication = publication;
    const entries = (items: readonly ContextMenuItem[]): ContextMenuEntry[] =>
      items.map((item) => {
        if (item.kind === 'separator') return { label: '', separator: true };
        if (item.kind === 'submenu') return { label: item.label, children: entries(item.children) };
        if (item.kind === 'heading') return { label: item.label, section: true };
        if (item.kind === 'disabled')
          return {
            label: item.label,
            disabled: true,
            ...('title' in item ? { reason: item.title } : {}),
            ...('shortcut' in item && typeof item.shortcut === 'string'
              ? { shortcut: item.shortcut }
              : {}),
          };
        return {
          label: item.label,
          ...(item.kind === 'text' ? { shortcut: item.shortcut } : {}),
          ...(item.kind === 'rich-rendering'
            ? { checked: item.checked, selection: 'multiple' as const }
            : {}),
          select: () => {
            this.#running++;
            const failed = (cause: unknown): void =>
              this.failed(
                cause,
                item.kind === 'rich-rendering'
                  ? 'Rich prompt rendering could not be changed. Reopen the menu and try again.'
                  : 'Reopen the prompt menu and try again.',
              );
            void activate(item)
              .then((accepted) => {
                if (!accepted) failed(new Error('The prompt action is no longer available.'));
              }, failed)
              .finally(() => {
                this.#running--;
                if (!this.#running && !this.#menu.isOpen()) this.presented(false);
              });
          },
        };
      });
    const lora =
      menu.actions?.kind === 'inline' && menu.actions.resource.resolution === 'found'
        ? this.loraMenu(menu.actions.resource.model.backendValue)
        : [];
    const own = entries(menu.items);
    const filter = this.loraFilter();
    const models = filter ? [filter, ...lora] : lora;
    this.#menu.open({
      label: 'Prompt actions',
      entries: models.length ? [...own, { label: '', separator: true }, ...models] : own,
      anchor: { kind: 'pointer', x: menu.anchor.left, y: menu.anchor.bottom },
      focusReturn: this.#root.querySelector<HTMLElement>('.cm-content'),
      returnFocusOnSelect: false,
      attributes: { 'data-sc-prompt-menu': '' },
      closed: () => {
        queueMicrotask(() => {
          if (this.#publication !== publication) return;
          if (!this.#running) this.presented(false);
          dismiss();
        });
      },
    });
    this.presented(true);
  }

  /** Clear presentation without retiring a replacement native invocation. */
  hide(): void {
    if (this.#publication && !this.#running) this.presented(false);
    this.#publication = null;
    this.#menu.close();
  }

  /** Release the shared menu before the editor's DOM is removed. */
  dispose(): void {
    this.hide();
  }
}
