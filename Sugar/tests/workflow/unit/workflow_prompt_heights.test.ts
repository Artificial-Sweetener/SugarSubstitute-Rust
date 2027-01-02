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

/** Verify identity and persistence independently of the rendered prompt. */
import { expect, jest, test } from '@jest/globals';
import { WorkflowPromptHeights } from '../../../frontend/comfyui/ui/workflow/application/WorkflowPromptHeights.js';

test('fields, paths and drafts are independent, with no writes on restore or after closing', () => {
  let saved: unknown;
  const write = jest.fn((value: unknown) => {
    saved = value;
  });
  const views = new WorkflowPromptHeights(null, write);
  views.bind('a', 'workflows/a.json', null);
  views.bind('b', 'workflows/b.json', null);
  const field = views.field('a', 'positive')!;
  field.record(220);
  field.record(220);
  expect(views.field('a', 'negative')!.read()).toBeNull();
  expect(views.field('b', 'positive')!.read()).toBeNull();
  views.retain(['b']);
  field.record(380);
  const restored = new WorkflowPromptHeights(saved, write);
  restored.bind('new', 'workflows/a.json', null);
  const size = restored.field('new', 'positive')!;
  expect(size.read()).toBe(220);
  expect(write).toHaveBeenCalledTimes(1);
  size.record(null);
  const reopened = new WorkflowPromptHeights(saved, write);
  reopened.bind('again', 'workflows/a.json', null);
  expect(reopened.field('again', 'positive')!.read()).toBeNull();
});

test('the desktop entry restores late and Save As keeps the draft height', () => {
  let saved: unknown;
  const write = (value: unknown) => {
    saved = value;
  };
  const views = new WorkflowPromptHeights(null, write);
  views.bind('old', null, 'durable');
  views.field('old', 'positive')!.record(301);
  const next = new WorkflowPromptHeights(saved, write);
  next.bind('fresh', null, 'provisional');
  const height = next.field('fresh', 'positive')!;
  const restored = jest.fn();
  const stop = height.subscribe(restored);
  expect(height.read()).toBeNull();
  next.bind('fresh', null, 'durable');
  expect(restored).toHaveBeenCalledTimes(1);
  expect(height.read()).toBe(301);
  stop();
  next.bind('fresh', 'workflows/saved.json', 'durable');
  const afterSave = new WorkflowPromptHeights(saved, write);
  afterSave.bind('file', 'workflows/saved.json', null);
  expect(afterSave.field('file', 'positive')!.read()).toBe(301);
});

test('malformed heights cannot affect valid neighbors', () => {
  const views = new WorkflowPromptHeights(
    [
      null,
      [
        'file:A',
        [
          ['first', -5],
          ['second', 129],
          ['third', '170'],
        ],
      ],
    ],
    jest.fn(),
  );
  views.bind('a', 'A', null);
  expect(['first', 'second', 'third'].map((name) => views.field('a', name)?.read())).toEqual([
    null,
    129,
    null,
  ]);
});
