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

/** A row of two fields whose geometry follows the row's scroll position, as a browser lays it out. */
function scrollingRow(row: { left: number; width: number }) {
  const fields = document.createElement('div');
  document.body.append(fields);
  let position = 0;
  const layout = { scheduler: 487, steps: 121, input: [42, 60] as [number, number] };
  const box = (left: number, width: number) => ({ left, right: left + width, width }) as DOMRect;
  const control = (key: string, left: () => number, width: () => number): HTMLInputElement => {
    const element = document.createElement('div');
    element.dataset.overrideKey = key;
    const input = document.createElement('input');
    element.append(input);
    fields.append(element);
    element.getBoundingClientRect = () => box(row.left + left() - position, width());
    return input;
  };
  control(
    'scheduler',
    () => 0,
    () => layout.scheduler,
  );
  const steps = control(
    'steps',
    () => layout.scheduler,
    () => layout.steps,
  );
  steps.getBoundingClientRect = () =>
    box(row.left + layout.scheduler + layout.input[0] - position, layout.input[1]);
  Object.defineProperties(fields, {
    clientWidth: { value: row.width },
    scrollWidth: { get: () => layout.scheduler + layout.steps + 400 },
    scrollLeft: {
      get: () => position,
      set: (value: number) => {
        position = Math.max(0, Math.min(value, fields.scrollWidth - fields.clientWidth));
      },
    },
  });
  fields.getBoundingClientRect = () => box(row.left, row.width);
  return { fields, steps, layout, at: () => position, scroll: (to: number) => (position = to) };
}

test('returns the control being edited when a commit widens its own field past the row', () => {
  const { fields, steps, layout, at, scroll } = scrollingRow({ left: 305, width: 364 });
  const fieldLayout = new OverrideToolbarFieldLayout(fields);
  fieldLayout.reconcile();
  // The person edits Steps with its input flush against the row's right edge.
  scroll(225);
  steps.focus();
  expect(steps.getBoundingClientRect().right).toBe(669);
  // Committing the value adds the field's release control: the field grows and its input moves
  // 27px to the right, past the edge, while the field itself is still partly in view.
  layout.steps = 177;
  layout.input = [69, 80];
  expect(steps.getBoundingClientRect().right).toBe(716);
  fieldLayout.reconcile();
  expect(steps.getBoundingClientRect().right).toBe(669);
  expect(at()).toBe(272);
  // A later layout that moves nothing leaves the row where it is.
  fieldLayout.reconcile();
  expect(at()).toBe(272);
  fields.remove();
});

test('clips a focused control the person scrolled across the row edge no further than they did', () => {
  const { fields, steps, layout, at, scroll } = scrollingRow({ left: 305, width: 364 });
  const fieldLayout = new OverrideToolbarFieldLayout(fields);
  steps.focus();
  fieldLayout.reconcile();
  // The person wheels the row until half of the focused input is past the right edge.
  scroll(195);
  expect(steps.getBoundingClientRect().right).toBe(699);
  // Firefox leaves a clicked control where it is, so an edit can begin on one that is clipped.
  layout.steps = 177;
  layout.input = [69, 80];
  expect(steps.getBoundingClientRect().right).toBe(746);
  fieldLayout.reconcile();
  expect(steps.getBoundingClientRect().right).toBe(699);
  expect(at()).toBe(242);
  // A control that outgrows the row is shown from its start: the other edge is not clipped for it.
  layout.input = [42, 60];
  scroll(225);
  steps.blur();
  steps.focus();
  layout.input = [69, 400];
  fieldLayout.reconcile();
  expect(steps.getBoundingClientRect().left).toBe(305);
  expect(at()).toBe(556);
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
