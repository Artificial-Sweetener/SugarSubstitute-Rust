//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026 - 2027  Artificial Sweetener and contributors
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
/** Exercise scene failure visibility and delivery in the presence of host UI layers. */
import { expect, jest, test } from '@jest/globals';
import { ScrollbarLayers } from '../../../frontend/comfyui/ui/surface/appearance/ScrollbarLayers.js';
import { scrollbarPresentationCss } from '../../../frontend/comfyui/ui/surface/appearance/ScrollbarStyles.js';
import { SceneFailureReports } from '../../../frontend/comfyui/ui/execution/application/SceneFailureReports.js';
import { SceneFailureNotices } from '../../../frontend/comfyui/ui/execution/presentation/SceneFailureNotices.js';

test('Details orders causes and jobs by scene even when history beats the first failure event', () => {
  const notices = new SceneFailureNotices(document, () => false);
  const reports = new SceneFailureReports((report) =>
    notices.show(report, () => reports.dismiss(report)),
  );
  const run = {
    id: 'out-of-order',
    scenes: ['Dawn', 'Noon', 'Dusk', 'Night'].map((title, order) => ({ key: title, title, order })),
  };
  const fail = (key: string, message: string) =>
    reports.failed({ run, key }, key + '-job', {
      message,
      kind: 'Error',
      node: 'Sampler',
      trace: key,
    });
  const rows = () =>
    [...document.querySelectorAll('.sc-scene-diagnostics section')].map((section) =>
      [...section.querySelectorAll('summary')].map((item) => item.textContent),
    );
  try {
    fail('Night', 'A');
    fail('Noon', 'B');
    fail('Dusk', 'A');
    expect(document.querySelector('.sc-scene-diagnostics')).toBeNull();
    document.querySelector<HTMLElement>('.sc-scene-actions > :first-child')!.click();
    expect(rows()).toEqual([['Noon'], ['Dusk', 'Night']]);
    const expanded = document.querySelector<HTMLDetailsElement>(
      '.sc-scene-diagnostics section:last-child details',
    )!;
    expanded.open = true;
    const summary = expanded.querySelector('summary')!;
    summary.focus();
    fail('Dawn', 'A');
    expect(rows()).toEqual([['Dawn', 'Dusk', 'Night'], ['Noon']]);
    expect(document.activeElement).toBe(summary);
    expect(expanded.open).toBe(true);
    expect(expanded.querySelector('code')?.textContent).toBe('Job Dusk-job');
  } finally {
    notices.dispose();
    reports.dispose();
  }
});

test.each([true, false])(
  'a failed scene mount respects whether a lasting host notice was shown (%s)',
  (available) => {
    const error = new Error('Mount failed');
    const fallback = jest.fn((_message: string, _cause: unknown) => available);
    const notices = new SceneFailureNotices(document, fallback);
    const reports = new SceneFailureReports((report) =>
      notices.show(report, () => reports.dismiss(report)),
    );
    const run = {
      id: 'first',
      scenes: ['Dawn', 'Night'].map((title, order) => ({ key: title, title, order })),
    };
    const problem = { message: 'Bad input', kind: 'ValueError', node: 'Sampler', trace: '' };
    const deliver = () => reports.failed({ run, key: 'Dawn' }, 'a', problem);
    const mount = jest.spyOn(Element.prototype, 'prepend').mockImplementationOnce(() => {
      throw error;
    });
    try {
      if (available) deliver();
      else expect(deliver).toThrow(error);
      expect(fallback).toHaveBeenCalledWith(expect.stringContaining('Dawn'), error);
      expect(fallback).toHaveBeenCalledWith(expect.stringContaining('Bad input'), error);
      expect(document.querySelector('[aria-label="Scene failures"]')).toBeNull();
      deliver();
      reports.failed({ run, key: 'Night' }, 'b', problem);
      expect(fallback).toHaveBeenCalledTimes(1);
      const notice = document.querySelector('[aria-label="Scene failures"]');
      if (available) expect(notice).toBeNull();
      else expect(notice?.textContent).toContain('2 of 2 scenes failed');
      reports.failed({ run: { ...run, id: 'second' }, key: 'Dawn' }, 'c', problem);
      expect(document.querySelectorAll('[aria-label="Scene failures"]')).toHaveLength(
        available ? 1 : 2,
      );
    } finally {
      mount.mockRestore();
      notices.dispose();
      reports.dispose();
    }
  },
);

test('the scrollbar above scene failures leaves notice text and actions uncovered', () => {
  const notices = new SceneFailureNotices(document, () => false);
  const reports = new SceneFailureReports((report) =>
    notices.show(report, () => reports.dismiss(report)),
  );
  const layers = new ScrollbarLayers(document);
  const style = document.createElement('style');
  style.textContent = scrollbarPresentationCss();
  document.head.append(style);
  try {
    const key = 'Dawn';
    const run = { id: 'first', scenes: [{ key, title: key, order: 0 }] };
    reports.failed({ run, key }, 'a', {
      message: 'Bad input',
      kind: 'ValueError',
      node: 'Sampler',
      trace: '',
    });
    const row = document.querySelector<HTMLElement>('[aria-label="Scene failures"]');
    const stack = row?.parentElement;
    if (!row || !stack) throw new Error('Missing scene failure notice.');
    const layer = layers.mount(stack, document.createElement('div'), document.createElement('div'));
    expect(layer.parentElement).toBe(stack);
    expect(getComputedStyle(row).pointerEvents).toBe('auto');
    expect(getComputedStyle(layer).pointerEvents).toBe('none');
    expect(getComputedStyle(layer).backgroundColor).toBe(getComputedStyle(stack).backgroundColor);
  } finally {
    layers.clear();
    style.remove();
    notices.dispose();
    reports.dispose();
  }
});
