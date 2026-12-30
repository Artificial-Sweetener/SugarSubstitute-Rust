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
/** Verify the effect of SugarCubes' prestartup hook in the running host, and how a page start ends. */
import type { Page } from '@playwright/test';
import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import { expect, test } from '../support/LiveComfy.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

test('saved model root redirects the native loader catalog before nodes register', async ({
  request,
}) => {
  const status = await request.get('/api/sugarcubes/v1/models/root');
  await expect(status).toBeOK();
  const root: unknown = await status.json();
  if (!isRecord(root)) throw new Error('Invalid model-root response');
  const schema = await request.get('/api/object_info/CheckpointLoaderSimple');
  await expect(schema).toBeOK();
  const info: unknown = await schema.json();
  await test.info().attach('measured-host-state', {
    body: JSON.stringify({
      schemaVersion: root.schemaVersion,
      usesDefault: root.usesDefault,
      restartRequired: root.restartRequired,
      activeIsConfigured: root.activeModelRoot === root.configuredModelRoot,
      activeFolder: String(root.activeModelRoot).split(/[\\/]/).pop(),
      loaderListsRedirectedFile: JSON.stringify(info).includes(
        '"compatibility-catalog-only.safetensors"',
      ),
    }),
    contentType: 'application/json',
  });
  expect(root).toMatchObject({ schemaVersion: 1, usesDefault: false, restartRequired: false });
  expect(root.activeModelRoot).toEqual(root.configuredModelRoot);
  expect(root.activeModelRoot).toEqual(expect.stringMatching(/compatibility-models$/));
  expect(info).toMatchObject({
    CheckpointLoaderSimple: { input: { required: { ckpt_name: expect.any(Array) } } },
  });
  expect(JSON.stringify(info)).toContain('"compatibility-catalog-only.safetensors"');
});

test('output management recognizes native save and preview nodes and their image inputs', async ({
  request,
}) => {
  const response = await request.get('/api/sugarcubes/output-saving/capabilities');
  await expect(response).toBeOK();
  const capabilities: unknown = await response.json();
  const listed: unknown[] =
    isRecord(capabilities) && isRecord(capabilities.data) && Array.isArray(capabilities.data.nodes)
      ? capabilities.data.nodes
      : [];
  const schemas: Record<string, unknown> = {};
  for (const name of ['SaveImage', 'PreviewImage']) {
    const info = await request.get('/api/object_info/' + name);
    await expect(info).toBeOK();
    schemas[name] = await info.json();
  }
  const native = (name: string): unknown => {
    const schema = schemas[name];
    const definition = isRecord(schema) ? schema[name] : undefined;
    const input = isRecord(definition) && isRecord(definition.input) ? definition.input : {};
    const images = isRecord(input.required) ? input.required.images : undefined;
    return {
      outputNode: isRecord(definition) ? definition.output_node : undefined,
      images: Array.isArray(images) ? images[0] : undefined,
    };
  };
  await test.info().attach('measured-host-state', {
    body: JSON.stringify({
      managed: listed.filter(
        (node) =>
          isRecord(node) && (node.class_type === 'SaveImage' || node.class_type === 'PreviewImage'),
      ),
      native: { SaveImage: native('SaveImage'), PreviewImage: native('PreviewImage') },
    }),
    contentType: 'application/json',
  });
  expect(capabilities).toMatchObject({
    success: true,
    data: {
      nodes: expect.arrayContaining([
        { class_type: 'SaveImage', managed: true, kind: 'save', image_input: 'images' },
        { class_type: 'PreviewImage', managed: true, kind: 'preview', image_input: 'images' },
      ]),
    },
  });
  for (const name of ['SaveImage', 'PreviewImage']) {
    expect(schemas[name]).toHaveProperty([name, 'output_node'], true);
    expect(schemas[name]).toHaveProperty([name, 'input', 'required', 'images', '0'], 'IMAGE');
  }
});

test('the model library identifies an SD3 checkpoint from its tensor shapes and leaves an unknown model unclassified', async ({
  request,
}) => {
  const readCatalog = async () => {
    const response = await request.get('/api/sugarcubes/v1/models', {
      params: { kind: 'checkpoints' },
    });
    await expect(response).toBeOK();
    const catalog: unknown = await response.json();
    if (!isRecord(catalog) || !Array.isArray(catalog.models))
      throw new Error('Expected the checkpoint catalog');
    const rows: unknown[] = catalog.models;
    const architectures: Record<string, unknown> = {};
    for (const row of rows) {
      if (
        isRecord(row) &&
        typeof row.value === 'string' &&
        row.value.startsWith('compatibility-')
      ) {
        architectures[row.value] = row.architecture;
      }
    }
    return architectures;
  };
  const expected = {
    'compatibility-sd3.safetensors': {
      base: 'SD3',
      comfyClass: 'SD3',
      source: 'comfy_tensor_shapes',
    },
    'compatibility-catalog-only.safetensors': null,
  };
  try {
    await expect.poll(readCatalog).toMatchObject(expected);
  } finally {
    await test.info().attach('measured-host-state', {
      body: JSON.stringify(await readCatalog()),
      contentType: 'application/json',
    });
  }
});

/** The facts of ComfyUI's page start the desktop app reads to tell a slow start from a lost one. */
interface StartingPage {
  comfyAPI?: {
    app?: {
      app?: {
        vueAppReady?: boolean;
        positionConversion?: unknown;
        extensionManager?: { spinner?: boolean };
      };
    };
  };
}

/** Load the page and name the first state in which its start no longer runs, seen in any frame. */
async function endOfStart(page: Page): Promise<unknown> {
  await page.goto('/', { waitUntil: 'commit', timeout: OPERATION_HANG_GUARD_MS });
  const ended = await page.waitForFunction(
    () => {
      const app = (window as StartingPage).comfyAPI?.app?.app;
      if (!app?.vueAppReady) return false;
      if (app.positionConversion) return 'finished';
      return app.extensionManager?.spinner === false && 'failed';
    },
    undefined,
    { polling: 'raf', timeout: OPERATION_HANG_GUARD_MS },
  );
  return ended.jsonValue();
}

test(
  'a page start of ComfyUI that lost a request ends unlike one that finished',
  { tag: '@browser' },
  async ({ page }) => {
    const users = page.waitForRequest(
      (request) => new URL(request.url()).pathname === '/api/users',
      {
        timeout: OPERATION_HANG_GUARD_MS,
      },
    );
    const complete = await endOfStart(page);
    const asked = new URL((await users).url()).pathname;
    let lost = false;
    await page.route(
      (address) => address.pathname === '/api/extensions',
      (route) => {
        if (lost) return route.continue();
        lost = true;
        return route.abort('connectionreset');
      },
    );
    const measured = { complete, asked, interrupted: await endOfStart(page) };
    for (const name of ['measured-host-state', 'measured-host-outcome'])
      await test.info().attach(name, {
        body: JSON.stringify(measured),
        contentType: 'application/json',
      });
    expect(measured).toEqual({
      complete: 'finished',
      asked: '/api/users',
      interrupted: 'failed',
    });
  },
);
