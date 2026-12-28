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
/** Each left panel closes from one button: Comfy's own where it draws one, the frame's elsewhere. */
import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { SidebarPanelClose } from '../../../frontend/comfyui/ui/surface/frame/SidebarPanelClose.js';

let button: SidebarPanelClose;
let close: jest.Mock<() => void>;

beforeEach(() => {
  document.documentElement.setAttribute('data-sc-substitute-frame', '');
  close = jest.fn<() => void>();
  button = new SidebarPanelClose(document, close);
  button.setup();
});
afterEach(() => {
  button.dispose();
  document.documentElement.removeAttribute('data-sc-substitute-frame');
  document.head.replaceChildren();
  document.body.replaceChildren();
});

/** Mount a panel the way Comfy does, with the given header, and let the frame see it. */
async function openPanel(header: string): Promise<HTMLElement> {
  document.body.replaceChildren();
  const panel = document.createElement('div');
  panel.className = 'side-bar-panel';
  panel.innerHTML = `<div class="comfy-vue-side-bar-header">${header}</div>`;
  document.body.append(panel);
  await settled();
  return panel;
}

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const ours = (): NodeListOf<HTMLElement> => document.querySelectorAll('.sc-sidebar-close');

test('a panel that Comfy gives no close button gets the frame’s, which closes it', async () => {
  const panel = await openPanel('<div class="p-toolbar"><div class="p-toolbar-end"></div></div>');
  expect(ours()).toHaveLength(1);
  expect(ours()[0]?.parentElement).toBe(panel);
  ours()[0]?.click();
  expect(close).toHaveBeenCalledTimes(1);
});

test('a panel with Comfy’s own close button gets no second one', async () => {
  await openPanel('<button data-testid="sidebar-close-button"></button>');
  expect(ours()).toHaveLength(0);
});

test('the frame’s button leaves when Comfy’s arrives with the panel’s content', async () => {
  const panel = await openPanel('');
  expect(ours()).toHaveLength(1);
  const native = document.createElement('button');
  native.dataset.testid = 'sidebar-close-button';
  panel.querySelector('.comfy-vue-side-bar-header')?.append(native);
  await settled();
  expect(ours()).toHaveLength(0);
});

test('a panel’s header actions make room for the frame’s button instead of lying under it', async () => {
  const panel = await openPanel('<div class="p-toolbar"><div class="p-toolbar-end"></div></div>');
  const actions = panel.querySelector('.p-toolbar-end');
  if (!actions) throw new Error('Missing header actions');
  // Comfy ends its actions 16px from the panel's edge; the button takes the last 34px.
  expect(Number.parseFloat(getComputedStyle(actions).marginRight)).toBeGreaterThanOrEqual(18);
});
