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
/** Prove plain text fields take SugarCubes' edit menu exactly where the host lets them. */
import { afterEach, expect, jest, test } from '@jest/globals';
import {
  textFieldEditEntries,
  FIELD_MENU_OWNER,
  TextFieldEditMenu,
} from '../../../frontend/comfyui/ui/menus/TextFieldEditMenu.js';
import { SystemClipboard } from '../../../frontend/comfyui/ui/core/SystemClipboard.js';
import {
  containMenuGesture,
  menuSurface,
} from '../../../frontend/comfyui/ui/menus/MenuDispatcher.js';
import type { HostDescriptionSource } from '../../../frontend/comfyui/ui/core/embedded/HostDescriptionState.js';

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(document, 'execCommand');
});

/** Stand in for the browser's editing commands, which jsdom does not have. */
function editingCommands(answer: (command: string) => boolean = () => true) {
  const commands = jest.fn((command: string, _ui?: boolean, _text?: string) => answer(command));
  Object.defineProperty(document, 'execCommand', { configurable: true, value: commands });
  return commands;
}

/** A host that does or does not declare `editing.text-menus`. */
function host(textMenus: boolean): HostDescriptionSource {
  return {
    read: () => ({ declares: (name: string) => textMenus && name === 'editing.text-menus' }),
    subscribe: () => () => undefined,
  } as unknown as HostDescriptionSource;
}

function rightClick(target: Element): MouseEvent {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: 5,
    clientY: 5,
  });
  target.dispatchEvent(event);
  return event;
}

function labels(): string[] {
  return [...document.querySelectorAll('[data-sc-floating-surface] [role^="menuitem"]')].map(
    (row) => row.textContent?.trim() ?? '',
  );
}

test('with the host capability every text field takes the edit menu, ComfyUI fields included', () => {
  const menu = new TextFieldEditMenu(document, host(true), jest.fn());
  menu.setup();
  const comfy = document.createElement('textarea');
  comfy.value = 'a prompt';
  document.body.append(comfy);
  expect(rightClick(comfy).defaultPrevented).toBe(true);
  expect(labels()).toEqual(['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Select all']);
  menu.dispose();
});

test('without it only fields on SugarCubes surfaces take the menu; the browser keeps the rest', () => {
  const menu = new TextFieldEditMenu(document, host(false), jest.fn());
  menu.setup();
  const comfy = document.createElement('input');
  document.body.append(comfy);
  expect(rightClick(comfy).defaultPrevented).toBe(false);
  const surface = document.createElement('div');
  surface.setAttribute('data-sc-style-theme-root', '');
  const hostInput = document.createElement('input');
  surface.append(hostInput);
  document.body.append(surface);
  expect(rightClick(hostInput).defaultPrevented).toBe(false);
  surface.className = 'sugarcubes-cube-face';
  const own = document.createElement('input');
  surface.append(own);
  document.body.append(surface);
  expect(rightClick(own).defaultPrevented).toBe(true);
  menu.dispose();
});

test('a control that owns its field menu keeps it; non-text inputs are never touched', () => {
  const menu = new TextFieldEditMenu(document, host(true), jest.fn());
  menu.setup();
  const picker = document.createElement('div');
  picker.setAttribute(FIELD_MENU_OWNER, '');
  const owned = document.createElement('input');
  const ownMenu = jest.fn();
  picker.addEventListener('contextmenu', ownMenu);
  picker.append(owned);
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  document.body.append(picker, checkbox);
  rightClick(owned);
  expect(labels()).toEqual([]);
  expect(ownMenu).toHaveBeenCalledTimes(1);
  expect(rightClick(checkbox).defaultPrevented).toBe(false);
  menu.dispose();
});

test('a node that stops the right-click on its way back still leaves the field its edit menu', () => {
  const menu = new TextFieldEditMenu(document, host(true), jest.fn());
  menu.setup();
  // ComfyUI's Nodes 2.0 card cancels and stops every right-click inside it for its node menu.
  const node = document.createElement('div');
  const nodeMenu = jest.fn((event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  node.addEventListener('contextmenu', nodeMenu);
  const steps = document.createElement('input');
  node.append(steps);
  document.body.append(node);
  expect(rightClick(steps).defaultPrevented).toBe(true);
  expect(labels()).toEqual(['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Select all']);
  expect(nodeMenu).not.toHaveBeenCalled();
  menu.dispose();
});

test('an empty part of a SugarCubes card leaves the right-click to the node menu around it', () => {
  const menu = new TextFieldEditMenu(document, host(true), jest.fn());
  menu.setup();
  const masonry = document.createElement('div');
  masonry.className = 'sugarcubes-workflow-masonry';
  const node = document.createElement('div');
  const body = document.createElement('div');
  node.append(body);
  masonry.append(node);
  document.body.append(masonry);
  // ComfyUI's node opens Rename, Copy, Bypass and the rest from this event, and only when it is
  // still unanswered does a menu built on Reka open.
  const answered: boolean[] = [];
  const nodeMenu = (event: Event): void => {
    answered.push(event.defaultPrevented);
    event.preventDefault();
    event.stopPropagation();
  };
  node.addEventListener('contextmenu', nodeMenu);
  expect(rightClick(body).defaultPrevented).toBe(true);
  expect(answered).toEqual([false]);
  const key = new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true });
  expect(body.dispatchEvent(key)).toBe(true);
  menu.dispose();
});

test('the browser menu stays off a SugarCubes surface once nobody has answered the right-click', () => {
  const menu = new TextFieldEditMenu(document, host(true), jest.fn());
  const owned = document.createElement('div');
  owned.className = 'sugarcubes-cube-face';
  const outside = document.createElement('div');
  document.body.append(owned, outside);
  expect(rightClick(owned).defaultPrevented).toBe(false);
  menu.setup();
  expect(rightClick(owned).defaultPrevented).toBe(true);
  expect(rightClick(outside).defaultPrevented).toBe(false);
  expect(labels()).toEqual([]);
  menu.dispose();
  expect(rightClick(owned).defaultPrevented).toBe(false);
});

test('a control that keeps its gestures from the card still withholds the browser menu', () => {
  const card = document.createElement('div');
  card.className = 'sugarcubes-workflow-masonry';
  const control = document.createElement('div');
  card.append(control);
  document.body.append(card);
  const cardMenu = jest.fn();
  card.addEventListener('contextmenu', cardMenu);
  containMenuGesture(control);
  expect(rightClick(control).defaultPrevented).toBe(true);
  expect(cardMenu).not.toHaveBeenCalled();
});

test('a document-level menu that answers first, such as Dimensions, keeps the right-click', () => {
  const menu = new TextFieldEditMenu(document, host(true), jest.fn());
  menu.setup();
  const dimensions = (event: Event): void => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  document.addEventListener('contextmenu', dimensions, true);
  const width = document.createElement('input');
  document.body.append(width);
  rightClick(width);
  expect(labels()).toEqual([]);
  document.removeEventListener('contextmenu', dimensions, true);
  menu.dispose();
});

test('rows follow the field: read-only takes no edits, nothing selected copies nothing', () => {
  const menu = new TextFieldEditMenu(document, host(true), jest.fn());
  menu.setup();
  const field = document.createElement('input');
  field.value = 'width';
  field.readOnly = true;
  document.body.append(field);
  field.setSelectionRange(0, 0);
  rightClick(field);
  const disabled = [...document.querySelectorAll('[data-sc-floating-surface] [role^="menuitem"]')]
    .filter((row) => row.getAttribute('aria-disabled') === 'true')
    .map((row) => row.textContent?.trim());
  expect(disabled).toEqual(['Undo', 'Redo', 'Cut', 'Copy', 'Paste']);
  menu.dispose();
});

test('nested surfaces claim one pointer or keyboard gesture and release to their parent', () => {
  const parent = document.createElement('div');
  const button = document.createElement('button');
  parent.append(button);
  document.body.append(parent);
  const outer = jest.fn((e: MouseEvent) => e.preventDefault());
  const inner = jest.fn((e: MouseEvent) => e.preventDefault());
  menuSurface(parent, outer);
  const release = menuSurface(button, inner);
  expect(rightClick(button).defaultPrevented).toBe(true);
  expect(
    button.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }),
    ),
  ).toBe(false);
  expect(inner).toHaveBeenCalledTimes(2);
  expect(outer).not.toHaveBeenCalled();
  release();
  rightClick(button);
  expect(outer).toHaveBeenCalledTimes(1);
});

test('Copy and Cut work on a plain http address, where the page has no clipboard of its own', async () => {
  expect(navigator.clipboard).toBeUndefined();
  const commands = editingCommands();
  const failure = jest.fn();
  const field = document.createElement('textarea');
  field.value = 'a red apple';
  document.body.append(field);
  const row = (name: string) =>
    textFieldEditEntries(field, new SystemClipboard(document), failure).find(
      (entry) => entry.label === name,
    )!;
  for (const [name, command] of [
    ['Copy', 'copy'],
    ['Cut', 'cut'],
  ] as const) {
    field.setSelectionRange(2, 5);
    expect(row(name).disabled).toBeUndefined();
    commands.mockClear();
    row(name).select?.();
    // The browser copies its own selection, so it answers inside the click that asked.
    expect(commands).toHaveBeenCalledTimes(1);
    expect(commands).toHaveBeenCalledWith(command, false, undefined);
    expect(document.activeElement).toBe(field);
  }
  expect(row('Paste')).toMatchObject({ disabled: true });
  await Promise.resolve();
  expect(failure).not.toHaveBeenCalled();
});

test('plain commands retain private text, direction, composition and the original paste target', async () => {
  const menu = new TextFieldEditMenu(document, host(true), jest.fn());
  menu.setup();
  const field = document.createElement('input');
  document.body.append(field);
  field.value = 'café and tea';
  field.focus();
  const clipboard = new SystemClipboard(document);
  jest.spyOn(clipboard, 'readable').mockReturnValue(true);
  let accepted = true;
  const commands = editingCommands(() => accepted);
  let resolve: (value: string) => void = () => undefined;
  jest.spyOn(clipboard, 'readText').mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const failure = jest.fn();
  const action = (name: string) =>
    textFieldEditEntries(field, clipboard, failure).find((row) => row.label === name)!;
  try {
    field.type = 'password';
    field.select();
    expect(action('Copy').disabled).toBe(true);
    expect(action('Cut').disabled).toBe(true);
    field.type = 'text';
    field.setSelectionRange(0, 4, 'backward');
    action('Copy').select?.();
    expect(commands).toHaveBeenLastCalledWith('copy', false, undefined);
    expect(field.selectionDirection).toBe('backward');
    const cut = action('Cut');
    field.setSelectionRange(0, 4, 'forward');
    cut.select?.();
    expect(commands).toHaveBeenCalledTimes(1);
    action('Paste').select?.();
    field.setSelectionRange(5, 8);
    resolve('new');
    await Promise.resolve();
    await Promise.resolve();
    expect(field.value).toBe('café and tea');
    expect(failure).not.toHaveBeenCalled();
    field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    expect(action('Paste').disabled).toBe(true);
    field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    accepted = false;
    action('Cut').select?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(failure).toHaveBeenCalledWith(expect.any(Error));
    expect(field.value).toBe('café and tea');
  } finally {
    menu.dispose();
  }
});
