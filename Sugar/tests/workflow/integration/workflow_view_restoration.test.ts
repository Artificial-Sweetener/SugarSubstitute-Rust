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
/** Prove presentation restoration follows committed workflow sessions and tolerates storage failure. */
import { jest } from '@jest/globals';
import { WorkflowSessionStore } from '../../../frontend/comfyui/ui/execution/application/WorkflowSessionStore.js';
import { workflowSessionId } from '../../../frontend/comfyui/ui/execution/domain/ExecutionIdentity.js';
import {
  ComfyWorkflowViewPreferences,
  WORKFLOW_VIEW_STORAGE_KEY,
  PROMPT_HEIGHT_STORAGE_KEY,
} from '../../../frontend/comfyui/ui/workflow/infrastructure/ComfyWorkflowViewPreferences.js';

const documents = {
  opensInMasonry: (_sessionId: string): boolean => false,
  recordView: jest.fn((_view: 'masonry' | 'graph') => true),
};

test('restores both choices atomically after activation and performs zero reads/writes on repeated switches', () => {
  const sessions = new WorkflowSessionStore();
  const a = { sessionId: workflowSessionId('a'), title: 'A', path: 'workflows/a.json' };
  const b = { sessionId: workflowSessionId('b'), title: 'B', path: 'workflows/b.json' };
  const storage = {
    getItem: jest.fn(() => JSON.stringify([{ path: a.path, canvas: false, masonry: true }])),
    setItem: jest.fn(),
  };
  sessions.synchronize([a, b], a.sessionId);
  documents.opensInMasonry = (id: string) => id === a.sessionId;
  const views = new ComfyWorkflowViewPreferences(
    sessions,
    () => storage,
    () => true,
    documents,
    { warn: jest.fn() },
  );
  views.setup();
  expect(views.snapshot).toEqual({ canvas: false, masonry: true, editorWidth: 0 });
  const listener = jest.fn(() => ({ ready: views.ready, ...views.snapshot }));
  views.subscribe(listener);
  const token = sessions.beginLoad();
  sessions.synchronize([a, b], b.sessionId);
  expect(views.ready).toBe(false);
  expect(views.snapshot).toEqual({ canvas: false, masonry: true, editorWidth: 0 });
  views.change({ canvas: true });
  expect(storage.setItem).not.toHaveBeenCalled();
  sessions.completeLoad(token, true);
  expect(views.ready).toBe(true);
  expect(views.snapshot).toEqual({ canvas: true, masonry: false, editorWidth: 0 });
  expect(listener).toHaveBeenCalledTimes(2);
  views.change({ canvas: false, masonry: true });
  expect(storage.setItem).toHaveBeenCalledWith(WORKFLOW_VIEW_STORAGE_KEY, expect.any(String));
  storage.setItem.mockClear();
  for (let index = 0; index < 100; index++) {
    const load = sessions.beginLoad();
    sessions.synchronize([a, b], index % 2 === 0 ? a.sessionId : b.sessionId);
    sessions.completeLoad(load, true);
    expect(views.snapshot).toEqual({ canvas: false, masonry: true, editorWidth: 0 });
  }
  // The view switch was recorded in the workflow, not in browser storage.
  expect(documents.recordView).toHaveBeenCalledWith('masonry');
  expect(storage.getItem).toHaveBeenCalledTimes(1);
  expect(storage.setItem).not.toHaveBeenCalled();
  views.dispose();
});

test('does not let failed loads or unavailable storage discard accepted user choices', () => {
  const sessions = new WorkflowSessionStore();
  const a = { sessionId: workflowSessionId('a'), title: 'A', path: 'workflows/a.json' };
  sessions.synchronize([a], a.sessionId);
  const logger = { warn: jest.fn() };
  const views = new ComfyWorkflowViewPreferences(
    sessions,
    () => {
      throw new Error('Storage denied');
    },
    () => true,
    documents,
    logger,
  );
  views.setup();
  views.change({ canvas: false, masonry: true });
  expect(logger.warn).toHaveBeenCalledTimes(3);
  expect(views.snapshot).toEqual({ canvas: false, masonry: true, editorWidth: 0 });
  const token = sessions.beginLoad();
  sessions.completeLoad(token, false);
  expect(views.ready).toBe(false);
  expect(views.snapshot).toEqual({ canvas: false, masonry: true, editorWidth: 0 });
  views.dispose();
});

test('embedded choices follow checkpoint occurrences and imported views follow their document', () => {
  const sessions = new WorkflowSessionStore();
  const a = { sessionId: workflowSessionId('a'), title: 'Duplicate', path: 'workflows/a.json' };
  const b = { sessionId: workflowSessionId('b'), title: 'Duplicate', path: 'workflows/b.json' };
  sessions.synchronize([a, b], a.sessionId);
  const storage = {
    getItem: jest.fn(() =>
      JSON.stringify([
        {
          path: a.path,
          canvas: false,
          editorWidth: 290,
          scroll: { cube: 'old', offset: 4 },
        },
      ]),
    ),
    setItem: jest.fn(),
  };
  const isCube = new Set<string>();
  const recordView = jest.fn(() => true);
  const views = new ComfyWorkflowViewPreferences(
    sessions,
    () => storage,
    () => true,
    { opensInMasonry: (id) => isCube.has(id), recordView },
    { warn: jest.fn() },
  );
  views.useDesktopCheckpoint(true);
  views.setup();
  expect(views.snapshot).toEqual({ canvas: false, masonry: false, editorWidth: 290 });
  views.restore(a.sessionId, { canvas: true, masonry: true, editorWidth: 660 });
  views.restoreScroll(a.sessionId, { cube: 'A', offset: 39 });
  expect(views.snapshot).toEqual({ canvas: true, masonry: false, editorWidth: 660 });
  expect(views.captureScroll(a.sessionId)).toEqual({ cube: 'A', offset: 39 });

  sessions.synchronize([a, b], b.sessionId);
  expect(views.snapshot.editorWidth).toBe(0);
  expect(views.captureScroll(b.sessionId)).toBeNull();
  isCube.add(b.sessionId);
  views.documentBuilt();
  expect(views.snapshot.masonry).toBe(true);
  expect(recordView).not.toHaveBeenCalled();
  views.change({ canvas: false });
  views.bindScroll()?.record({ cube: 'B', offset: 60 });
  expect(storage.setItem).not.toHaveBeenCalled();
  views.dispose();
});

test('a prompt mounted during loading follows the committed tab and never writes through to a sibling', () => {
  const sessions = new WorkflowSessionStore();
  const a = { sessionId: workflowSessionId('a'), title: 'Duplicate', path: 'workflows/a.json' };
  const b = { sessionId: workflowSessionId('b'), title: 'Duplicate', path: 'workflows/b.json' };
  const storage = {
    getItem: jest.fn((key: string) =>
      key === PROMPT_HEIGHT_STORAGE_KEY
        ? JSON.stringify([['file:' + b.path, [['positive', 208]]]])
        : null,
    ),
    setItem: jest.fn(),
  };
  sessions.synchronize([a, b], a.sessionId);
  const views = new ComfyWorkflowViewPreferences(
    sessions,
    () => storage,
    () => true,
    {
      ...documents,
      savedPath: (id) => (id === a.sessionId ? a.path : b.path),
    },
    { warn: jest.fn() },
  );
  views.useDesktopCheckpoint(true);
  views.setup();
  const load = sessions.beginLoad();
  const memory = views.promptHeight('positive');
  const restored = jest.fn();
  const stop = memory.subscribe(restored);
  expect(memory.read()).toBeNull();
  sessions.synchronize([a, b], b.sessionId);
  sessions.completeLoad(load, true);
  expect(restored).toHaveBeenCalledTimes(1);
  expect(memory.read()).toBe(208);
  sessions.synchronize([a, b], a.sessionId);
  expect(views.promptHeight('positive').read()).toBeNull();
  expect(storage.getItem).toHaveBeenCalledTimes(2);
  expect(storage.setItem).not.toHaveBeenCalled();
  memory.record(250);
  expect(storage.setItem).toHaveBeenCalledWith(
    PROMPT_HEIGHT_STORAGE_KEY,
    JSON.stringify([['file:' + b.path, [['positive', 250]]]]),
  );
  stop();
  views.dispose();
});
