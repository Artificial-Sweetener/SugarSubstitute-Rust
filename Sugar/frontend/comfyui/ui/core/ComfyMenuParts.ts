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
/** Identify native PrimeVue, Reka and LiteGraph menu elements for reversible Cube actions and frame styling. */
const context = '.p-contextmenu';

/**
 * Resolve the native row from an icon or click target inside a mounted menu: a list item in a
 * PrimeVue menu, a menu item element in the Reka menus Comfy 1.57 uses.
 */
export function closestComfyMenuRow(element: Element | null): HTMLElement | null {
  return element?.closest<HTMLElement>('li,[role^="menuitem"]') ?? null;
}

/** Find the text of a native menu row, which a Reka row keeps in the first nested span. */
export function findComfyMenuRowLabel(row: Element | null | undefined): HTMLElement | null {
  return (
    row?.querySelector<HTMLElement>('.p-menu-item-label') ??
    row?.querySelector<HTMLElement>(':scope > span > span') ??
    null
  );
}

/** PrimeVue menu roots and row parts used by native action lookup and frame styles. */
export const comfyMenuParts = Object.freeze({
  context,
  roots: [context, '.p-tieredmenu', '.p-menu'].join(','),
  items: '.p-contextmenu-item,.p-tieredmenu-item,.p-menu-item',
  content: '.p-contextmenu-item-content,.p-tieredmenu-item-content,.p-menu-item-content',
  submenuLabel: '.p-menu-submenu-label',
  itemLabel: '.p-menu-item-label',
});

/** Comfy's own menu components, which replace PrimeVue's: a Reka surface whose rows carry their state. */
export const comfyRekaMenuParts = Object.freeze({
  root: '[role="menu"][data-reka-menu-content]',
  item: '[role^="menuitem"]',
  highlighted: '[data-highlighted]',
  disabled: '[data-disabled]',
  checked: '[data-state="checked"]',
  separator: '[role="separator"]',
});

/** An icon by its PrimeIcons class or, from Comfy 1.61, its Lucide class matched as a whole token. */
const actionIcon = (prime: string, lucide: string): string =>
  `:is(.pi-${prime},[class~="icon-[lucide--${lucide}]"])`;

/** The icons that name a workflow or breadcrumb menu row's action, in every host's icon set. */
export const comfyMenuActionIcons = Object.freeze({
  rename: actionIcon('pencil', 'pencil'),
  save: actionIcon('save', 'save'),
  download: actionIcon('download', 'download'),
  clear: actionIcon('trash', 'trash-2'),
  close: actionIcon('times', 'x'),
  search: actionIcon('search', 'search'),
});

/** The classic LiteGraph context menu renders separate title, action, disabled and separator rows. */
export const liteGraphMenuParts = Object.freeze({
  root: '.litecontextmenu',
  title: '.litemenu-title',
  entry: '.litemenu-entry',
  disabled: '.disabled',
  separator: '.separator',
});

/**
 * Close a host menu whose row SugarCubes handled in the host's place. The host closes its menu
 * when it handles a row itself; a Reka menu also keeps the rest of the page inert while open.
 *
 * Both menus close on Escape. PrimeVue's listens on its own list, so the key is delivered there
 * and goes no further: an Escape that reached the document would also leave the open graph. A
 * Reka menu listens on the document and keeps the key from everything behind it.
 */
export function dismissComfyMenu(menu: HTMLElement): void {
  const list = menu.matches('[role="menu"]')
    ? menu
    : (menu.querySelector<HTMLElement>('[role="menu"]') ?? menu);
  const reka = list.matches(comfyRekaMenuParts.root);
  list.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      bubbles: reka,
      cancelable: true,
    }),
  );
}
