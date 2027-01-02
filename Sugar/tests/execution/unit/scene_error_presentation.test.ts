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
/** Prove the notification boundary leaves native event processing and unrelated dialog choices alone. */
import { ComfySceneErrorPresentation } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfySceneErrorPresentation.js';

function fixture(legacy = false) {
  const presented: string[] = [];
  const reported: string[] = [];
  const errors = {
    lastPromptError: null as null | { message: string },
    lastExecutionError: null as null | { prompt_id: string },
    showErrorOverlay() {
      presented.push('overlay');
    },
    showExecutionError(event: { prompt_id: string }) {
      presented.push(event.prompt_id);
    },
  };
  const dialog = {
    showDialog(request: { key: string; props?: unknown }) {
      presented.push(request.key);
      return 'opened';
    },
  };
  const original = dialog.showDialog;
  let rejection: unknown = null;
  const guard = new ComfySceneErrorPresentation(
    () => rejection,
    (id) => {
      if (id !== 'prompt:ours') return false;
      reported.push(id);
      return true;
    },
  );
  if (legacy) Reflect.deleteProperty(errors, 'showExecutionError');
  guard.bind('executionError', errors);
  guard.bind('dialog', dialog);
  return {
    errors,
    dialog,
    guard,
    presented,
    reported,
    original,
    refuse: (reason: unknown) => {
      rejection = reason;
    },
  };
}

test.each(['overlay', 'dialog'])(
  'legacy %s can run before the public listener and remains available by hand',
  (surface) => {
    const { guard, dialog, errors, presented, reported } = fixture(true);
    const api = new EventTarget();
    let seen = 0;
    const display = () => {
      if (surface === 'overlay') errors.showErrorOverlay();
      else dialog.showDialog({ key: 'global-execution-error' });
    };
    api.addEventListener('execution_error', () => {
      seen++;
      errors.lastExecutionError = { prompt_id: seen === 1 ? 'ours' : 'other' };
      display();
      dialog.showDialog({ key: 'workflow' });
    });
    api.addEventListener('execution_error', (event) => {
      if ((event as CustomEvent<string>).detail === 'ours')
        guard.claim('prompt:ours', errors.lastExecutionError);
    });
    api.dispatchEvent(new CustomEvent('execution_error', { detail: 'ours' }));
    expect(presented).toEqual(['workflow']);
    expect(reported).toEqual(['prompt:ours']);
    // A manual inspection and another workflow can report exactly the same underlying problem.
    display();
    api.dispatchEvent(new CustomEvent('execution_error', { detail: 'other' }));
    expect(seen).toBe(2);
    const native = surface === 'dialog' ? 'global-execution-error' : 'overlay';
    expect(presented).toEqual(['workflow', native, native, 'workflow']);
  },
);

test('a job-aware host can request display first without blocking later manual inspection', () => {
  const { guard, dialog, errors, presented, reported } = fixture();
  errors.lastExecutionError = { prompt_id: 'ours' };
  errors.showExecutionError(errors.lastExecutionError);
  guard.claim('prompt:ours', errors.lastExecutionError);
  expect(dialog.showDialog({ key: 'global-execution-error' })).toBe('opened');
  errors.showErrorOverlay();
  expect(presented).toEqual(['global-execution-error', 'overlay']);
  expect(reported).toEqual(['prompt:ours']);
});

test('separate overlay actions keep automatic scene errors scoped to the job and graph', () => {
  const { guard, presented, reported, refuse, dialog } = fixture();
  const nodes = () => ({ '9': { errors: [{ type: 'bad_input', message: 'Check width' }] } });
  const diagnostics = {
    nodeErrorsFor: (graph: string) => (graph === 'validation' ? nodes() : null),
    promptErrorFor: (graph: string) => (graph === 'rejected' ? { message: 'Rejected' } : null),
    showErrorOverlayIfViewed(graph: string) {
      presented.push(graph);
    },
  };
  const overlay = {
    showExecutionError(graph: string, event: { prompt_id: string }) {
      presented.push(graph + ':' + event.prompt_id);
    },
  };
  guard.bind('executionError', diagnostics);
  guard.bind('errorOverlay', overlay);
  overlay.showExecutionError('active', { prompt_id: 'ours' });
  overlay.showExecutionError('active', { prompt_id: 'ordinary' });
  expect(reported).toEqual(['prompt:ours']);
  expect(dialog.showDialog({ key: 'global-execution-error' })).toBe('opened');
  refuse({ response: { error: { message: 'Rejected' } } });
  diagnostics.showErrorOverlayIfViewed('rejected');
  diagnostics.showErrorOverlayIfViewed('other');
  refuse({ response: { node_errors: nodes() } });
  diagnostics.showErrorOverlayIfViewed('validation');
  diagnostics.showErrorOverlayIfViewed('unrelated');
  refuse(null);
  diagnostics.showErrorOverlayIfViewed('rejected');
  expect(presented).toEqual([
    'active:ordinary',
    'global-execution-error',
    'other',
    'unrelated',
    'rejected',
  ]);
  guard.dispose();
  overlay.showExecutionError('active', { prompt_id: 'ours' });
  expect(presented.at(-1)).toBe('active:ours');
});

test('deferred presentation uses a job ID while a native refusal is scoped to its own prompt', () => {
  const { guard, dialog, errors, presented, refuse } = fixture();
  guard.claim('prompt:ours', {});
  errors.showExecutionError({ prompt_id: 'ours' });
  errors.showExecutionError({ prompt_id: 'theirs' });
  const reason = Object.assign(new Error('Not allowed'), {
    response: { error: { message: 'Rejected' } },
  });
  refuse(reason);
  const prompt = {
    key: 'global-error',
    props: { error: { reportType: 'promptExecutionError', traceback: reason.stack } },
  };
  dialog.showDialog(prompt);
  dialog.showDialog({
    key: 'global-error',
    props: { error: { reportType: 'promptExecutionError', traceback: 'different' } },
  });
  errors.lastPromptError = { message: 'Rejected' };
  errors.showErrorOverlay();
  errors.lastPromptError = { message: 'Other error' };
  errors.showErrorOverlay();
  refuse(null);
  dialog.showDialog(prompt);
  expect(presented).toEqual(['theirs', 'global-error', 'overlay', 'global-error']);
});

test('teardown restores owned actions and disables a wrapper still held by another extension', () => {
  const { guard, errors, dialog, presented, original } = fixture();
  guard.claim('prompt:ours', {});
  const held = errors.showExecutionError;
  const later = (event: { prompt_id: string }) => held.call(errors, event);
  errors.showExecutionError = later;
  guard.dispose();
  expect(dialog.showDialog).toBe(original);
  expect(errors.showExecutionError).toBe(later);
  errors.showExecutionError({ prompt_id: 'ours' });
  expect(presented).toEqual(['ours']);
});

test('unavailable presentation and a read-only store preserve native error reporting', () => {
  const shown: string[] = [];
  const store = {
    showExecutionError({ prompt_id }: { prompt_id: string }) {
      shown.push(prompt_id);
    },
  };
  const guard = new ComfySceneErrorPresentation(
    () => null,
    () => false,
  );
  const locked = Object.freeze({ ...store });
  guard.bind('executionError', locked);
  guard.bind('executionError', store);
  locked.showExecutionError({ prompt_id: 'unmodifiable' });
  store.showExecutionError({ prompt_id: 'unreported' });
  expect(shown).toEqual(['unmodifiable', 'unreported']);
  guard.dispose();
});
