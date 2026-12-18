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
/** Verify width contention preserves full controls whenever scrolling cannot be avoided. */
import { expect, jest, test } from '@jest/globals';
import { OverrideToolbarFieldLayout } from '../../../frontend/comfyui/ui/relations/presentation/OverrideToolbarFieldLayout.js';

test('shrinks only when minimum widths can fit, restores preferred widths on overflow, and recovers after resizing', () => {
  const fields = document.createElement('div');
  let available = 400;
  Object.defineProperties(fields, {
    clientWidth: { get: () => available },
    scrollWidth: {
      get: () =>
        fields.hasAttribute('data-sc-override-overflow') ? 720 : Math.max(344, available),
    },
  });
  const layout = new OverrideToolbarFieldLayout(fields);
  layout.reconcile();
  expect(fields.hasAttribute('data-sc-override-overflow')).toBe(false);
  available = 240;
  layout.reconcile();
  expect(fields.hasAttribute('data-sc-override-overflow')).toBe(true);
  expect(fields.scrollWidth).toBe(720);
  layout.reconcile();
  expect(fields.scrollWidth).toBe(720);
  available = 400;
  layout.reconcile();
  expect(fields.hasAttribute('data-sc-override-overflow')).toBe(false);
  fields.hidden = true;
  available = 0;
  layout.reconcile();
  expect(fields.hasAttribute('data-sc-override-overflow')).toBe(false);
});

test('keeps the field being edited in view when its growth turns the row into a scroller', () => {
  const fields = document.createElement('div');
  document.body.append(fields);
  const control = (key: string): HTMLElement => {
    const element = document.createElement('div');
    element.dataset.overrideKey = key;
    element.append(document.createElement('input'));
    fields.append(element);
    return element;
  };
  const steps = control('steps');
  const seed = control('seed');
  let position = 0;
  let widths: [number, number] = [100, 100];
  const box = (left: number, width: number) => ({ left, right: left + width }) as DOMRect;
  Object.defineProperties(fields, {
    clientWidth: { value: 200 },
    scrollWidth: { get: () => widths[0] + widths[1] },
    scrollLeft: {
      get: () => position,
      set: (value: number) => {
        position = Math.max(0, Math.min(value, fields.scrollWidth - fields.clientWidth));
      },
    },
  });
  fields.getBoundingClientRect = () => box(50, 200);
  steps.getBoundingClientRect = () => box(50 - position, widths[0]);
  seed.getBoundingClientRect = () => box(50 + widths[0] - position, widths[1]);
  const layout = new OverrideToolbarFieldLayout(fields);
  layout.reconcile();
  expect(fields.hasAttribute('data-sc-override-overflow')).toBe(false);
  seed.querySelector('input')!.focus();
  // The edited Seed outgrows the shrunk row, every field takes its preferred width again and
  // Seed lands wholly to the right of the row; it is brought back from its start.
  widths = [220, 240];
  layout.reconcile();
  expect(fields.hasAttribute('data-sc-override-overflow')).toBe(true);
  expect(position).toBe(220);
  steps.querySelector('input')!.focus();
  layout.reconcile();
  expect(position).toBe(0);
  // A focused field the person scrolled partly into view stays where they put it.
  seed.querySelector('input')!.focus();
  position = 100;
  layout.reconcile();
  expect(position).toBe(100);
  seed.querySelector('input')!.blur();
  position = 60;
  layout.reconcile();
  expect(position).toBe(60);
  fields.remove();
});

test('preserves the horizontal end while probing a shrinkable docked layout', () => {
  const fields = document.createElement('div');
  fields.setAttribute('data-sc-override-overflow', '');
  let position = 480;
  Object.defineProperties(fields, {
    clientWidth: { value: 240 },
    scrollWidth: {
      get: () => (fields.hasAttribute('data-sc-override-overflow') ? 720 : 344),
    },
    scrollLeft: {
      get: () => position,
      set: (value: number) => {
        position = Math.min(value, fields.scrollWidth - fields.clientWidth);
      },
    },
  });
  const removeAttribute = fields.removeAttribute.bind(fields);
  jest.spyOn(fields, 'removeAttribute').mockImplementation((name) => {
    removeAttribute(name);
    fields.scrollLeft = position;
  });
  const layout = new OverrideToolbarFieldLayout(fields);
  for (let iteration = 0; iteration < 3; iteration += 1) {
    layout.reconcile();
    expect(fields.scrollLeft).toBe(480);
    expect(fields.hasAttribute('data-sc-override-overflow')).toBe(true);
  }
});
