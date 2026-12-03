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

import { ScrollbarGutter } from '../../../frontend/comfyui/ui/surface/appearance/ScrollbarGutter.js';

test('reserves the gutter beside the author’s padding and gives it back', () => {
  const element = document.createElement('div');
  element.style.paddingRight = '6px';
  element.style.paddingBottom = '2px';
  document.body.replaceChildren(element);
  const gutter = new ScrollbarGutter(element);
  gutter.update(16, 0, 'photopro');
  expect(element.style.getPropertyValue('--sc-scrollbar-base-padding-right')).toBe('6px');
  expect(element.style.getPropertyValue('--sc-scrollbar-base-padding-bottom')).toBe('2px');
  expect(element.style.getPropertyValue('--sc-scrollbar-gutter-width')).toBe('16px');
  expect(element.hasAttribute('data-sc-scroll-gutter')).toBe(true);
  gutter.clear();
  expect(element.hasAttribute('data-sc-scroll-gutter')).toBe(false);
  expect(element.style.getPropertyValue('--sc-scrollbar-base-padding-right')).toBe('');
});

test('reads the author’s padding after a padding transition has ended, leaving others running', () => {
  const element = document.createElement('div');
  document.body.replaceChildren(element);
  // An engine reports the padding a running transition is leaving until that transition ends.
  let leaving = true;
  const transition = (transitionProperty: string) => ({
    transitionProperty,
    finish: jest.fn(() => {
      if (transitionProperty.startsWith('padding')) leaving = false;
    }),
  });
  const padding = [transition('padding-right'), transition('padding-bottom')];
  const other = transition('opacity');
  Object.assign(element, { getAnimations: () => [...padding, other] });
  jest.spyOn(window, 'getComputedStyle').mockImplementation(
    () =>
      ({
        getPropertyValue: () => '',
        paddingRight: leaving ? '20px' : '0px',
        paddingBottom: leaving ? '4px' : '0px',
      }) as unknown as CSSStyleDeclaration,
  );
  new ScrollbarGutter(element).update(16, 0, 'photopro');
  expect(padding.map((entry) => entry.finish.mock.calls.length)).toEqual([1, 1]);
  expect(other.finish).not.toHaveBeenCalled();
  expect(element.style.getPropertyValue('--sc-scrollbar-base-padding-right')).toBe('0px');
  expect(element.style.getPropertyValue('--sc-scrollbar-base-padding-bottom')).toBe('0px');
});
