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
import { expect, jest, test } from '@jest/globals';

import { settledStyle } from '../../../frontend/comfyui/ui/core/SettledStyle.js';

test('ends only the transitions on the named properties before the style is read', () => {
  const element = document.createElement('div');
  document.body.replaceChildren(element);
  const transition = (transitionProperty: string) => ({ transitionProperty, finish: jest.fn() });
  const opacity = transition('opacity');
  const width = transition('width');
  const keyframes = { finish: jest.fn() };
  Object.assign(element, { getAnimations: () => [opacity, width, keyframes] });
  element.style.opacity = '0.63';
  expect(settledStyle(element, ['opacity'])?.opacity).toBe('0.63');
  expect(opacity.finish).toHaveBeenCalledTimes(1);
  expect(width.finish).not.toHaveBeenCalled();
  expect(keyframes.finish).not.toHaveBeenCalled();
});

test('reads the style of an element in an engine that reports no animations', () => {
  const element = document.createElement('div');
  document.body.replaceChildren(element);
  element.style.paddingRight = '6px';
  expect(settledStyle(element, ['padding-right'])?.paddingRight).toBe('6px');
});
