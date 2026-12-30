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
/** Verify script-only image handling composes with Comfy's file authority. */

import { WorkflowFileIntent } from '../../../frontend/comfyui/ui/core/file_drag/DraggedFiles.js';
import { jest } from '@jest/globals';
import { openSerializedComfyWorkflow } from '../../../frontend/comfyui/ui/core/ComfyWorkflowOpening.js';
import {
  SugarScriptImageFileHostAdapter,
  type SugarScriptFileHost,
} from '../../../frontend/comfyui/ui/sugarscript/SugarScriptImageFileHostAdapter.js';
import type { PngArtifactInput } from '../../../frontend/comfyui/ui/sugarscript/PngSugarScriptArtifactReader.js';

test('a picture dropped again onto its own untouched tab stays in that tab', async () => {
  interface Tab {
    path: string;
    content: string;
    isTemporary: boolean;
    isModified: boolean;
  }
  const allocated = new Map<string, Tab>();
  const workflow = {
    activeWorkflow: null as Tab | null,
    openWorkflows: [] as Tab[],
    getWorkflowByPath: (path: string) => allocated.get(path),
    createNewTemporary(name: string, graph: object): Tab {
      const path = 'workflows/' + name;
      const tab = { path, content: JSON.stringify(graph), isTemporary: true, isModified: false };
      allocated.set(path, tab);
      return tab;
    },
    closeWorkflow: jest.fn(async () => undefined),
  };
  const host = {
    extensionManager: { workflow },
    handleFile: jest.fn(async (_file: File) => undefined),
    async loadGraphData(graph: object, _clean: boolean, _view: boolean, target: Tab) {
      target.content = JSON.stringify(graph);
      if (!workflow.openWorkflows.includes(target)) workflow.openWorkflows.push(target);
      workflow.activeWorkflow = target;
    },
  };
  createAdapter(host, async () => undefined).setup();
  const drop = (id: string) =>
    host.handleFile(pngFile(textChunk('workflow', JSON.stringify({ ...ordinaryWorkflow(), id }))));
  const tabs = () => workflow.openWorkflows.map((tab) => tab.path);
  await drop('first');
  await drop('first');
  expect(tabs()).toEqual(['workflows/recipe.json']);

  // Another workflow under the same file name, and any edit, keep the tab as it is.
  await drop('other');
  expect(tabs()).toEqual(['workflows/recipe.json', 'workflows/recipe (2).json']);
  workflow.activeWorkflow = workflow.openWorkflows[0]!;
  workflow.activeWorkflow.isModified = true;
  await drop('first');
  expect(tabs()).toHaveLength(3);
});

test('native workflow failures restore the prior graph and close only the failed destination', async () => {
  const previous = { filename: 'Previous', content: JSON.stringify(ordinaryWorkflow()) };
  const sibling = { filename: 'Sibling', content: '{}' };
  const openWorkflows = [sibling, previous];
  const allocated = new Map<string, typeof previous>();
  const workflow = {
    activeWorkflow: previous,
    openWorkflows,
    getWorkflowByPath: (path: string) => allocated.get(path),
    createNewTemporary(name: string, graph: object) {
      const path = 'workflows/' + name;
      const tab = {
        filename: name.slice(0, -5),
        content: JSON.stringify(graph),
        path,
        isTemporary: true,
      };
      allocated.set(path, tab);
      return tab;
    },
    closeWorkflow: jest.fn(async (target: typeof previous) => {
      allocated.delete('workflows/' + target.filename + '.json');
      const index = openWorkflows.indexOf(target);
      if (index >= 0) openWorkflows.splice(index, 1);
    }),
  };
  let current = previous.content;
  const host = {
    extensionManager: { workflow },
    handleFile: jest.fn(async (_file: File) => undefined),
    async loadGraphData(graph: unknown, _clean: boolean, _view: boolean, target: typeof previous) {
      current = JSON.stringify(graph);
      if (target.filename === 'recipe') return;
      if (target !== previous) {
        openWorkflows.push(target);
        workflow.activeWorkflow = target;
        throw new Error('Native graph loading failed.');
      }
      workflow.activeWorkflow = previous;
    },
  };
  createAdapter(host, async () => undefined).setup();
  const png = pngFile(textChunk('workflow', JSON.stringify(ordinaryWorkflow())));
  await expect(host.handleFile(png)).rejects.toThrow('Comfy did not open the new workflow.');
  expect(current).toBe(previous.content);
  expect(openWorkflows).toEqual([sibling, previous]);
  expect(workflow.closeWorkflow).toHaveBeenCalledWith(
    expect.objectContaining({ filename: 'recipe' }),
  );
  expect(allocated.size).toBe(0);

  await expect(openSerializedComfyWorkflow(host, {}, 'Rejected')).rejects.toThrow(
    'Native graph loading failed.',
  );
  expect(workflow.closeWorkflow).toHaveBeenLastCalledWith(
    expect.objectContaining({ filename: 'Rejected' }),
  );
  expect(openWorkflows).toEqual([sibling, previous]);
  expect(workflow.activeWorkflow).toBe(previous);
  expect(current).toBe(previous.content);
});

test('imports a script-only image without invoking Comfy workflow loading', async () => {
  const original = jest.fn(async () => 'host');
  const host: SugarScriptFileHost = { handleFile: original };
  const importSource = jest.fn(async () => 'imported');
  const adapter = createAdapter(host, importSource);
  adapter.setup();

  const result = await host.handleFile(
    pngFile(textChunk('sugar_script', 'use "sdxl" as Base\n')),
    'file_drop',
  );

  expect(result).toBe('imported');
  expect(importSource).toHaveBeenCalledWith(
    'use "sdxl" as Base\n',
    expect.objectContaining({
      file: expect.objectContaining({ name: expect.stringMatching(/\.png$/) }),
    }),
  );
  expect(original).not.toHaveBeenCalled();
  adapter.dispose();
  expect(host.handleFile).toBe(original);
});

test('materializes valid SugarScript from paired images without loading stale workflow state', async () => {
  const original = jest.fn(async () => 'host');
  const host: SugarScriptFileHost = { handleFile: original };
  const importSource = jest.fn(async () => undefined);
  const retainWorkflowSource = jest.fn(async () => undefined);
  const validateWorkflow = jest.fn(async () => undefined);
  createAdapter(host, importSource, retainWorkflowSource, undefined, validateWorkflow).setup();
  const paired = pngFile(
    textChunk('sugar_script', 'use "sdxl" as Base\n'),
    textChunk('workflow', JSON.stringify(managedWorkflow())),
  );

  await expect(
    host.handleFile(paired, 'file_drop', { deferWarnings: true }),
  ).resolves.toBeUndefined();

  expect(importSource).toHaveBeenCalledWith(
    'use "sdxl" as Base\n',
    expect.objectContaining({
      file: expect.objectContaining({ name: expect.stringMatching(/\.png$/) }),
    }),
  );
  expect(validateWorkflow).toHaveBeenCalledWith(managedWorkflow());
  expect(original).not.toHaveBeenCalled();
  expect(retainWorkflowSource).not.toHaveBeenCalled();
});

test('materializes valid SugarScript even when the attached legacy workflow cannot be reconciled', async () => {
  const original = jest.fn(async () => 'host');
  const host: SugarScriptFileHost = { handleFile: original };
  const importSource = jest.fn(async () => 'imported');
  const importWorkflow = jest.fn(async () => 'reconciled-workflow');
  const push = jest.fn();
  const adapter = new SugarScriptImageFileHostAdapter({
    beginFile,
    host,
    importSource,
    importWorkflow,
    validateWorkflow: async () => {
      throw new Error('exact Cube artifact unavailable');
    },
    retainWorkflowSource: async () => undefined,
    feedback: { push },
    readErrorMessage: (error) => String(error),
  });
  adapter.setup();
  const paired = pngFile(
    textChunk('sugar_script', 'use "available.cube" as Available'),
    textChunk('workflow', JSON.stringify(managedWorkflow())),
  );

  await expect(host.handleFile(paired)).resolves.toBe('imported');

  expect(importSource).toHaveBeenCalledWith(
    'use "available.cube" as Available',
    expect.objectContaining({ file: expect.objectContaining({ name: 'recipe.png' }) }),
  );
  expect(importWorkflow).not.toHaveBeenCalled();
  expect(original).not.toHaveBeenCalled();
  expect(push).toHaveBeenCalledWith('success', 'SugarScript workflow imported', 'recipe.png');
});

test('delegates ordinary files without invoking either SugarScript use case', async () => {
  const original = jest.fn(async () => 'host');
  const host: SugarScriptFileHost = { handleFile: original };
  const importSource = jest.fn(async () => undefined);
  const retainWorkflowSource = jest.fn(async () => undefined);
  createAdapter(host, importSource, retainWorkflowSource).setup();
  const ordinary = {
    name: 'workflow.json',
    type: 'application/json',
    size: 2,
  } as File;

  await host.handleFile(ordinary, 'menu');

  expect(original).toHaveBeenCalledWith(ordinary, 'menu');
  expect(importSource).not.toHaveBeenCalled();
  expect(retainWorkflowSource).not.toHaveBeenCalled();
});

test('a generated image opens its workflow as Comfy does, then brings its run back', async () => {
  const order: string[] = [];
  const original = jest.fn(async () => {
    order.push('open');
    return 'host';
  });
  const host: SugarScriptFileHost = { handleFile: original };
  const restoreRun = jest.fn(async (_intent: WorkflowFileIntent, runId: string) => {
    order.push(`run ${runId}`);
  });
  const push = jest.fn();
  new SugarScriptImageFileHostAdapter({
    beginFile,
    host,
    importSource: async () => undefined,
    importWorkflow: async () => undefined,
    validateWorkflow: async () => undefined,
    retainWorkflowSource: async () => undefined,
    restoreRun,
    feedback: { push },
    readErrorMessage: (error) => String(error),
  }).setup();
  const image = pngFile(
    textChunk('workflow', JSON.stringify({ nodes: [] })),
    textChunk('sugarcubes_output', '{"run_id":"run-7","source_node_id":"cube:0"}'),
  );

  await expect(host.handleFile(image)).resolves.toBe('host');
  expect(order).toEqual(['open', 'run run-7']);

  // A run that cannot be brought back is reported; the opened workflow stays open.
  restoreRun.mockRejectedValueOnce(new Error('unreachable'));
  await expect(host.handleFile(image)).resolves.toBe('host');
  expect(push).toHaveBeenCalledWith('warning', 'Run images not restored', 'Error: unreachable');
});

test.each([
  ['a Python-saved Cube workflow', () => [textChunk('workflow', JSON.stringify(pythonWorkflow()))]],
  ['a managed Cube workflow', () => [textChunk('workflow', JSON.stringify(managedWorkflow()))]],
  ['SugarScript', () => [textChunk('sugar_script', 'cube demo')]],
])('a generated image carrying %s brings its run back once it opens', async (_kind, chunks) => {
  const order: string[] = [];
  const opened = async (): Promise<string> => {
    order.push('open');
    return 'opened';
  };
  const host: SugarScriptFileHost = { handleFile: async () => 'host' };
  new SugarScriptImageFileHostAdapter({
    beginFile,
    host,
    importSource: opened,
    importWorkflow: opened,
    validateWorkflow: async () => undefined,
    retainWorkflowSource: async () => undefined,
    restoreRun: async (_file, runId) => {
      order.push(`run ${runId}`);
    },
    readErrorMessage: (error) => String(error),
  }).setup();
  const image = pngFile(
    ...chunks(),
    textChunk('sugarcubes_output', '{"run_id":"run-7","source_node_id":"cube:0"}'),
  );

  await expect(host.handleFile(image)).resolves.toBe('opened');
  expect(order).toEqual(['open', 'run run-7']);
});

test('a generated image whose workflow cannot open brings no run back', async () => {
  const restoreRun = jest.fn(async () => undefined);
  const push = jest.fn();
  const host: SugarScriptFileHost = { handleFile: async () => 'host' };
  new SugarScriptImageFileHostAdapter({
    beginFile,
    host,
    importSource: async () => undefined,
    importWorkflow: async () => {
      throw new Error('The document of Cube A is invalid');
    },
    validateWorkflow: async () => undefined,
    retainWorkflowSource: async () => undefined,
    restoreRun,
    feedback: { push },
    readErrorMessage: (error) => String(error),
  }).setup();
  const image = pngFile(
    textChunk('workflow', JSON.stringify(pythonWorkflow())),
    textChunk('sugarcubes_output', '{"run_id":"run-7","source_node_id":"cube:0"}'),
  );

  await expect(host.handleFile(image)).resolves.toBeUndefined();
  expect(push).toHaveBeenCalledWith('error', 'Cube workflow import failed', expect.any(String));
  expect(restoreRun).not.toHaveBeenCalled();
});

test('falls back to the attached workflow when SugarScript materialization fails', async () => {
  const original = jest.fn(async () => 'host');
  const host: SugarScriptFileHost = { handleFile: original };
  const push = jest.fn();
  const importWorkflow = jest.fn(async () => 'workflow');
  const adapter = new SugarScriptImageFileHostAdapter({
    beginFile,
    host,
    importSource: async () => {
      throw new Error('located source diagnostic');
    },
    importWorkflow,
    validateWorkflow: async () => undefined,
    retainWorkflowSource: async () => {
      throw new Error('source diagnostics unavailable');
    },
    feedback: { push },
    readErrorMessage: (error) => String(error),
  });
  adapter.setup();
  const paired = pngFile(
    textChunk('sugar_script', 'invalid source'),
    textChunk('workflow', JSON.stringify(managedWorkflow())),
  );

  await expect(host.handleFile(paired)).resolves.toBe('workflow');

  expect(push).toHaveBeenCalledWith(
    'warning',
    'Workflow imported after SugarScript failed',
    'Error: located source diagnostic',
  );
  expect(original).not.toHaveBeenCalled();
  expect(importWorkflow).toHaveBeenCalledWith(
    managedWorkflow(),
    undefined,
    expect.objectContaining({
      file: expect.objectContaining({ name: expect.stringMatching(/\.png$/) }),
    }),
  );
});

test('loads a valid group-era workflow when exact Cube validation cannot resolve its source', async () => {
  const original = jest.fn(async () => 'native-workflow');
  const host: SugarScriptFileHost = { handleFile: original };
  const importSource = jest.fn(async () => {
    throw new Error('personal Cube not found');
  });
  const importWorkflow = jest.fn(async () => 'reconciled-workflow');
  const retainWorkflowSource = jest.fn(async () => undefined);
  const push = jest.fn();
  const adapter = new SugarScriptImageFileHostAdapter({
    beginFile,
    host,
    importSource,
    importWorkflow,
    validateWorkflow: async () => {
      throw new Error('exact Cube version could not be resolved');
    },
    retainWorkflowSource,
    feedback: { push },
    readErrorMessage: (error) => String(error),
  });
  adapter.setup();
  const paired = pngFile(
    textChunk('sugar_script', 'use "local/personal/missing.cube"@1.0.0 as Missing'),
    textChunk('workflow', JSON.stringify(managedWorkflow())),
  );

  await expect(host.handleFile(paired, 'file_drop', { deferWarnings: true })).resolves.toBe(
    'native-workflow',
  );

  expect(importSource).toHaveBeenCalledTimes(1);
  expect(importWorkflow).not.toHaveBeenCalled();
  expect(original).toHaveBeenCalledWith(paired, 'file_drop', { deferWarnings: true });
  expect(retainWorkflowSource).toHaveBeenCalledTimes(1);
  expect(push).toHaveBeenCalledWith(
    'warning',
    'Embedded workflow loaded after reconstruction failed',
    'Error: exact Cube version could not be resolved',
  );
});

test('loads a valid group-era workflow when exact reconciliation fails after source compilation', async () => {
  const original = jest.fn(async () => 'native-workflow');
  const host: SugarScriptFileHost = { handleFile: original };
  const importWorkflow = jest.fn(async () => {
    throw new Error('exact Cube artifact unavailable');
  });
  const retainWorkflowSource = jest.fn(async () => undefined);
  const push = jest.fn();
  const adapter = new SugarScriptImageFileHostAdapter({
    beginFile,
    host,
    importSource: async () => {
      throw new Error('source compilation failed');
    },
    importWorkflow,
    validateWorkflow: async () => undefined,
    retainWorkflowSource,
    feedback: { push },
    readErrorMessage: (error) => String(error),
  });
  adapter.setup();
  const paired = pngFile(
    textChunk('sugar_script', 'invalid source'),
    textChunk('workflow', JSON.stringify(managedWorkflow())),
  );

  await expect(host.handleFile(paired)).resolves.toBe('native-workflow');

  expect(importWorkflow).toHaveBeenCalledWith(
    managedWorkflow(),
    undefined,
    expect.objectContaining({
      file: expect.objectContaining({ name: expect.stringMatching(/\.png$/) }),
    }),
  );
  expect(original).toHaveBeenCalledWith(paired);
  expect(retainWorkflowSource).toHaveBeenCalledWith('invalid source');
  expect(push).toHaveBeenCalledWith(
    'warning',
    'Embedded workflow loaded after reconstruction failed',
    'Error: exact Cube artifact unavailable',
  );
});

test('imports a workflow-only image through exact reconciliation instead of Comfy', async () => {
  const original = jest.fn(async () => 'host');
  const host: SugarScriptFileHost = { handleFile: original };
  const importWorkflow = jest.fn(async () => 'workflow');
  createAdapter(host, async () => undefined, undefined, importWorkflow).setup();

  await expect(
    host.handleFile(pngFile(textChunk('workflow', JSON.stringify(managedWorkflow())))),
  ).resolves.toBe('workflow');

  expect(importWorkflow).toHaveBeenCalledWith(
    managedWorkflow(),
    undefined,
    expect.objectContaining({
      file: expect.objectContaining({ name: expect.stringMatching(/\.png$/) }),
    }),
  );
  expect(original).not.toHaveBeenCalled();
});

test('loads a workflow-only group-era image when exact reconciliation fails', async () => {
  const original = jest.fn(async () => 'native-workflow');
  const host: SugarScriptFileHost = { handleFile: original };
  const importWorkflow = jest.fn(async () => {
    throw new Error('personal Cube not found');
  });
  const push = jest.fn();
  const adapter = new SugarScriptImageFileHostAdapter({
    beginFile,
    host,
    importSource: async () => undefined,
    importWorkflow,
    validateWorkflow: async () => undefined,
    retainWorkflowSource: async () => undefined,
    feedback: { push },
    readErrorMessage: (error) => String(error),
  });
  adapter.setup();
  const workflowImage = pngFile(textChunk('workflow', JSON.stringify(managedWorkflow())));

  await expect(host.handleFile(workflowImage)).resolves.toBe('native-workflow');

  expect(original).toHaveBeenCalledWith(workflowImage);
  expect(push).toHaveBeenCalledWith(
    'warning',
    'Embedded workflow loaded after reconstruction failed',
    'Error: personal Cube not found',
  );
});

test('delegates a workflow-only native wild Cube image directly to Comfy', async () => {
  const original = jest.fn(async () => 'native-workflow');
  const host: SugarScriptFileHost = { handleFile: original };
  const importWorkflow = jest.fn(async () => 'reconciled-workflow');
  createAdapter(host, async () => undefined, undefined, importWorkflow).setup();
  const workflowImage = pngFile(textChunk('workflow', JSON.stringify(nativeWildCubeWorkflow())));

  await expect(host.handleFile(workflowImage, 'file_drop')).resolves.toBe('native-workflow');

  expect(original).toHaveBeenCalledWith(workflowImage, 'file_drop');
  expect(importWorkflow).not.toHaveBeenCalled();
});

test.each([
  ['native wild Cube', nativeWildCubeWorkflow()],
  ['ordinary Comfy', ordinaryWorkflow()],
])('loads an attached %s workflow when SugarScript compilation fails', async (_label, workflow) => {
  const original = jest.fn(async () => 'native-workflow');
  const host: SugarScriptFileHost = { handleFile: original };
  const importWorkflow = jest.fn(async () => 'reconciled-workflow');
  const retainWorkflowSource = jest.fn(async () => undefined);
  const push = jest.fn();
  const adapter = new SugarScriptImageFileHostAdapter({
    beginFile,
    host,
    importSource: async () => {
      throw new Error('source compilation failed');
    },
    importWorkflow,
    validateWorkflow: async () => undefined,
    retainWorkflowSource,
    feedback: { push },
    readErrorMessage: (error) => String(error),
  });
  adapter.setup();
  const paired = pngFile(
    textChunk('sugar_script', 'invalid source'),
    textChunk('workflow', JSON.stringify(workflow)),
  );

  await expect(host.handleFile(paired)).resolves.toBe('native-workflow');

  expect(original).toHaveBeenCalledWith(paired);
  expect(importWorkflow).not.toHaveBeenCalled();
  expect(retainWorkflowSource).toHaveBeenCalledWith('invalid source');
  expect(push).toHaveBeenCalledWith(
    'warning',
    'Embedded workflow loaded after reconstruction failed',
    'Error: source compilation failed',
  );
});

test('reports failure only when both reconstruction and native workflow loading fail', async () => {
  const original = jest.fn(async () => {
    throw new Error('embedded workflow is invalid');
  });
  const host: SugarScriptFileHost = { handleFile: original };
  const push = jest.fn();
  const adapter = new SugarScriptImageFileHostAdapter({
    beginFile,
    host,
    importSource: async () => {
      throw new Error('source compilation failed');
    },
    importWorkflow: async () => {
      throw new Error('exact Cube artifact unavailable');
    },
    validateWorkflow: async () => undefined,
    retainWorkflowSource: async () => undefined,
    feedback: { push },
    readErrorMessage: (error) => String(error),
  });
  adapter.setup();
  const paired = pngFile(
    textChunk('sugar_script', 'invalid source'),
    textChunk('workflow', JSON.stringify(managedWorkflow())),
  );

  await expect(host.handleFile(paired)).resolves.toBeUndefined();

  expect(original).toHaveBeenCalledWith(paired);
  expect(push).toHaveBeenCalledWith(
    'error',
    'Recipe image import failed',
    'Error: embedded workflow is invalid',
  );
  expect(push).not.toHaveBeenCalledWith('warning', expect.anything(), expect.anything());
});

test('reports source compilation failure without invoking Comfy as a fallback', async () => {
  const original = jest.fn(async () => 'host');
  const host: SugarScriptFileHost = { handleFile: original };
  const importSource = jest.fn(async () => {
    throw new Error('located source diagnostic');
  });
  const push = jest.fn();
  const adapter = new SugarScriptImageFileHostAdapter({
    beginFile,
    host,
    importSource,
    importWorkflow: async () => undefined,
    validateWorkflow: async () => undefined,
    retainWorkflowSource: async () => undefined,
    feedback: { push },
    readErrorMessage: (error) => String(error),
  });
  adapter.setup();

  await expect(
    host.handleFile(pngFile(textChunk('sugar_script', 'invalid source'))),
  ).resolves.toBeUndefined();

  expect(original).not.toHaveBeenCalled();
  expect(push).toHaveBeenCalledWith(
    'error',
    'SugarScript image import failed',
    'Error: located source diagnostic',
  );
});

test('delegates an unrelated malformed PNG once', async () => {
  const original = jest.fn(async () => 'host');
  const host: SugarScriptFileHost = { handleFile: original };
  createAdapter(
    host,
    jest.fn(async () => undefined),
  ).setup();
  const malformed = {
    name: 'ordinary.png',
    type: 'image/png',
    size: 9,
    arrayBuffer: async () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]).buffer,
  } as File;

  await expect(host.handleFile(malformed, 'file_drop')).resolves.toBe('host');
  expect(original).toHaveBeenCalledTimes(1);
});

test('does not remove a host wrapper installed after setup', () => {
  const original = jest.fn(async () => 'host');
  const host: SugarScriptFileHost = { handleFile: original };
  const adapter = createAdapter(
    host,
    jest.fn(async () => undefined),
  );
  adapter.setup();
  const laterWrapper = jest.fn(async () => 'later');
  host.handleFile = laterWrapper;

  adapter.dispose();

  expect(host.handleFile).toBe(laterWrapper);
});

test('a document-carried Cube workflow is imported from its saved text, never through the host', async () => {
  const original = jest.fn(async () => 'host');
  const host: SugarScriptFileHost = { handleFile: original };
  const push = jest.fn();
  const importWorkflow = jest.fn(
    async (_workflow: Record<string, unknown>, _source?: string) => 'rebuilt',
  );
  const adapter = new SugarScriptImageFileHostAdapter({
    beginFile,
    host,
    importSource: async () => undefined,
    importWorkflow,
    validateWorkflow: async () => undefined,
    retainWorkflowSource: async () => undefined,
    feedback: { push },
    readErrorMessage: (error) => (error instanceof Error ? error.message : String(error)),
  });
  adapter.setup();
  // The seed is written as text here: parsing it as a number is what loses its last digits.
  const source =
    '{"nodes":[],"extra":{"seed":17066688399168319613},"definitions":{"subgraphs":' +
    '[{"id":"a","nodes":[],"extra":{"sugarcubes_document":{"cube_id":"Example/Pack/A.cube"}}}]}}';

  await expect(host.handleFile(pngFile(textChunk('workflow', source)))).resolves.toBe('rebuilt');
  expect(importWorkflow).toHaveBeenCalledTimes(1);
  expect(importWorkflow.mock.calls[0]?.[1]).toBe(source);
  expect(original).not.toHaveBeenCalled();
  expect(push).toHaveBeenCalledWith('success', 'Cube workflow imported', expect.any(String));

  // A workflow this page saved carries native nodes beside each document: Comfy loads it.
  const native = source.replace('"id":"a","nodes":[]', '"id":"a","nodes":[{"id":1}]');
  await expect(host.handleFile(pngFile(textChunk('workflow', native)))).resolves.toBe('host');
  expect(importWorkflow).toHaveBeenCalledTimes(1);

  // Comfy cannot load Cubes without native nodes, so a failed rebuild is reported, not passed on.
  importWorkflow.mockRejectedValueOnce(new Error('The document of Cube A is invalid'));
  original.mockClear();
  await expect(host.handleFile(pngFile(textChunk('workflow', source)))).resolves.toBeUndefined();
  expect(original).not.toHaveBeenCalled();
  expect(push).toHaveBeenLastCalledWith(
    'error',
    'Cube workflow import failed',
    'The document of Cube A is invalid',
  );
});

function createAdapter(
  host: SugarScriptFileHost,
  importSource: (source: string) => Promise<unknown>,
  retainWorkflowSource: (source: string) => Promise<unknown> = async () => undefined,
  importWorkflow: (workflow: Record<string, unknown>) => Promise<unknown> = async () => undefined,
  validateWorkflow: (workflow: Record<string, unknown>) => Promise<unknown> = async () => undefined,
): SugarScriptImageFileHostAdapter {
  return new SugarScriptImageFileHostAdapter({
    beginFile,
    host,
    importSource,
    importWorkflow,
    validateWorkflow,
    retainWorkflowSource,
    readErrorMessage: (error) => String(error),
  });
}

/** The form SugarSubstitute's Python application saves: each Cube definition holds only its document. */
function pythonWorkflow(): Record<string, unknown> {
  return {
    nodes: [],
    definitions: {
      subgraphs: [
        { id: 'a', nodes: [], extra: { sugarcubes_document: { cube_id: 'Example/Pack/A.cube' } } },
      ],
    },
  };
}

function managedWorkflow(): Record<string, unknown> {
  return {
    groups: [
      {
        sugarcubes: {
          managed: true,
          cube_id: 'Artificial-Sweetener/Base-Cubes/demo.cube',
          cube_version: '1.0.0',
        },
      },
    ],
  };
}

function nativeWildCubeWorkflow(): Record<string, unknown> {
  return {
    nodes: [
      {
        id: 1,
        type: 'cube-definition',
        properties: {
          sugarcubes_kind: 'cube',
          sugarcubes_cube: { instance_id: 'instance-1' },
        },
      },
    ],
    definitions: {
      subgraphs: [
        {
          id: 'cube-definition',
          extra: {
            sugarcubes_kind: 'cube',
            sugarcubes_cube: {
              cube_id: 'local/personal/missing.cube',
              cube_version: '1.0.0',
            },
            sugarcubes_document: { cube_id: 'local/personal/missing.cube', version: '1.0.0' },
          },
        },
      ],
    },
  };
}

function ordinaryWorkflow(): Record<string, unknown> {
  return { nodes: [{ id: 1, type: 'KSampler' }], links: [] };
}

function pngFile(...metadataChunks: Uint8Array[]): File {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const header = chunk('IHDR', new Uint8Array(13));
  const end = chunk('IEND', new Uint8Array());
  const input = rawInput(concatenate(signature, header, ...metadataChunks, end));
  return {
    name: 'recipe.png',
    type: 'image/png',
    size: input.size,
    arrayBuffer: input.arrayBuffer,
  } as File;
}

function rawInput(bytes: Uint8Array): PngArtifactInput {
  return {
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.slice().buffer,
  };
}

function textChunk(keyword: string, value: string): Uint8Array {
  return chunk('tEXt', concatenate(latin1(keyword), new Uint8Array([0]), latin1(value)));
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(12 + data.byteLength);
  new DataView(bytes.buffer).setUint32(0, data.byteLength, false);
  bytes.set(latin1(type), 4);
  bytes.set(data, 8);
  return bytes;
}

function latin1(value: string): Uint8Array {
  return Uint8Array.from(value, (character) => character.charCodeAt(0));
}

function concatenate(...parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

test.each(['peer alone', 'rejected', 'replaced', 'success'])(
  'overlapping native opens retain exact ownership on %s',
  async (outcome) => {
    interface Tab {
      path: string;
      filename: string;
      isTemporary: boolean;
      content: string;
      isModified: boolean;
    }
    const previous: Tab = {
      path: 'workflows/dirty.json',
      filename: 'dirty',
      isTemporary: true,
      content: '{"edit":42}',
      isModified: true,
    };
    const inventory = new Map<string, Tab>([[previous.path, previous]]);
    const pending: { tab: Tab; finish: () => void; fail: () => void }[] = [];
    const workflow = {
      activeWorkflow: previous,
      openWorkflows: [previous],
      getWorkflowByPath: (path: string) => inventory.get(path),
      createNewTemporary(name: string, graph: object) {
        const raw = {
          path: 'workflows/' + name,
          filename: name.slice(0, -5),
          isTemporary: true,
          content: JSON.stringify(graph),
          isModified: false,
        };
        inventory.set(raw.path, new Proxy(raw, {}));
        return raw;
      },
      closeWorkflow: jest.fn(async (tab: Tab) => {
        inventory.delete(tab.path);
        workflow.openWorkflows = workflow.openWorkflows.filter((row) => row !== tab);
      }),
    };
    const host = {
      extensionManager: { workflow },
      loadGraphData(_graph: unknown, _clean: boolean, _view: boolean, tab: Tab) {
        return new Promise<void>((resolve, reject) =>
          pending.push({ tab, finish: resolve, fail: () => reject(new Error('rejected load')) }),
        );
      },
    };
    const first = openSerializedComfyWorkflow(host, { edit: 1 }, 'same');
    const peer = openSerializedComfyWorkflow(host, { edit: 2 }, 'same');
    const other = openSerializedComfyWorkflow(host, { edit: 3 }, 'other');
    expect(pending.map((entry) => entry.tab.filename)).toEqual(['same', 'same (2)', 'other']);
    const commit = async (index: number, request: Promise<object>) => {
      const entry = pending[index]!;
      workflow.openWorkflows.push(entry.tab);
      workflow.activeWorkflow = entry.tab;
      entry.finish();
      await request;
      entry.tab.isModified = true;
    };
    await commit(2, other);
    await commit(1, peer);
    const own = pending[0]!;
    const sameTitle = pending[1]!.tab;
    sameTitle.filename = 'same';
    if (outcome === 'success') await commit(0, first);
    else {
      if (outcome === 'replaced') inventory.set(own.tab.path, { ...own.tab });
      if (outcome === 'rejected') {
        workflow.openWorkflows.push(own.tab);
        own.fail();
      } else own.finish();
      await expect(first).rejects.toThrow(
        outcome === 'rejected' ? 'rejected load' : 'did not open',
      );
      expect(workflow.activeWorkflow).toBe(sameTitle);
    }
    expect(workflow.closeWorkflow.mock.calls.map(([tab]) => tab === own.tab)).toEqual(
      outcome === 'peer alone' || outcome === 'rejected' ? [true] : [],
    );
    expect(workflow.openWorkflows.slice(0, 3)).toEqual([previous, pending[2]!.tab, sameTitle]);
    expect(workflow.openWorkflows.slice(0, 3).map((tab) => [tab.content, tab.isModified])).toEqual([
      ['{"edit":42}', true],
      ['{"edit":3}', true],
      ['{"edit":2}', true],
    ]);
  },
);

/** Keep each fixture tied to the installed file handler. */
function beginFile(file: File, active: () => boolean): WorkflowFileIntent {
  return new WorkflowFileIntent(file, () => {
    if (!active()) throw new Error('Detached file handler');
  });
}
