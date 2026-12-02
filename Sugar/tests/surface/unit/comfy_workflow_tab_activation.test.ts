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
/** Prove a native workflow tab is activated through the control each Comfy generation listens on. */
import { expect, jest, test } from '@jest/globals';
import { activateComfyWorkflowTab } from '../../../frontend/comfyui/ui/surface/frame/ComfyFrameWorkflowAdapter.js';

afterEach(() => {
  document.body.replaceChildren();
});

test('a tab wrapped by its toggle button is activated by clicking that button', () => {
  const toggle = document.createElement('button');
  const tab = document.createElement('div');
  toggle.append(tab);
  document.body.append(toggle);
  const clicked = jest.fn();
  toggle.addEventListener('click', clicked);
  activateComfyWorkflowTab(tab);
  expect(clicked).toHaveBeenCalledTimes(1);
});

test('a tab holding its own trigger is activated by a primary press on that trigger', () => {
  const tab = document.createElement('div');
  const trigger = document.createElement('button');
  trigger.setAttribute('role', 'tab');
  const close = document.createElement('button');
  tab.append(trigger, close);
  document.body.append(tab);
  const pressed: number[] = [];
  trigger.addEventListener('mousedown', (event) => pressed.push(event.button));
  const others = jest.fn();
  trigger.addEventListener('click', others);
  close.addEventListener('mousedown', others);
  activateComfyWorkflowTab(tab);
  expect(pressed).toEqual([0]);
  expect(others).not.toHaveBeenCalled();
});

test('a tab with neither control refuses instead of activating something else', () => {
  const tab = document.createElement('div');
  document.body.append(tab);
  expect(() => {
    activateComfyWorkflowTab(tab);
  }).toThrow('Comfy workflow activation control is unavailable.');
});
