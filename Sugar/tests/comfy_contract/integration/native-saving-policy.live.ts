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

/** Follow native SaveImage from the ordinary prompt route through history to the actual PNG. */
import type { APIRequestContext, TestInfo } from '@playwright/test';
import UPNG from 'upng-js';
import { createHash } from 'node:crypto';
import { setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { expect, test } from '../support/LiveComfy.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

const settings = '/api/sugarcubes/output-saving/settings';
const privacy = '/api/sugar-test-host/image-privacy';

async function usingSavingPreferences(
  request: APIRequestContext,
  run: (original: Record<string, unknown>) => Promise<void>,
) {
  const read = await request.get(settings);
  await expect(read).toBeOK();
  const response: unknown = await read.json();
  if (!isRecord(response) || !isRecord(response.data) || !isRecord(response.data.preferences))
    throw new Error('The host returned no output-saving preferences.');
  const original = response.data.preferences;
  try {
    await run(original);
  } finally {
    await expect(await request.post(settings, { data: original })).toBeOK();
  }
}

async function save(request: APIRequestContext, client: string, color: number) {
  const prompt = {
    '1': { class_type: 'EmptyImage', inputs: { width: 24, height: 16, batch_size: 1, color } },
    '2': {
      class_type: 'SaveImage',
      inputs: { images: ['1', 0], filename_prefix: 'NativePolicyWitness' },
    },
  };
  const workflow = { version: 0.4, nodes: [], links: [], groups: [], extra: { witness: client } };
  const queued = await request.post('/api/prompt', {
    data: { client_id: client, prompt, extra_data: { extra_pnginfo: { workflow } } },
  });
  await expect(queued).toBeOK();
  const receipt: unknown = await queued.json();
  if (!isRecord(receipt) || typeof receipt.prompt_id !== 'string')
    throw new Error('Native SaveImage submission did not return its prompt identity.');
  const id = receipt.prompt_id;
  const history = async () => {
    const result = await request.get('/api/history/' + encodeURIComponent(id));
    await expect(result).toBeOK();
    const body: unknown = await result.json();
    return isRecord(body) && isRecord(body[id]) ? body[id] : undefined;
  };
  await expect.poll(history).toBeDefined();
  const row = await history();
  expect(row?.status).toMatchObject({ completed: true, status_str: 'success' });
  const executed = Array.isArray(row?.prompt) ? row.prompt[2] : undefined;
  const images =
    isRecord(row?.outputs) && isRecord(row.outputs['2']) ? row.outputs['2'].images : undefined;
  const image: unknown = Array.isArray(images) && images[0];
  if (
    !isRecord(image) ||
    typeof image.filename !== 'string' ||
    typeof image.subfolder !== 'string' ||
    typeof image.type !== 'string'
  )
    throw new Error('Native history did not return a downloadable SaveImage reference.');
  const file = await request.get('/api/view', {
    params: { filename: image.filename, subfolder: image.subfolder, type: image.type },
  });
  await expect(file).toBeOK();
  const png = UPNG.decode(Uint8Array.from(await file.body()).buffer);
  const tabs: unknown = png.tabs;
  const text = isRecord(tabs) && isRecord(tabs.tEXt) ? tabs.tEXt : {};
  return {
    node: isRecord(executed) && isRecord(executed['2']) ? executed['2'] : undefined,
    image,
    text,
    prompt,
    workflow,
    rgba: Array.from(new Uint8Array(UPNG.toRGBA8(png)[0]!).slice(0, 4)),
  };
}
async function observe(info: TestInfo, data: unknown) {
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(data),
  });
}

test('ordinary native SaveImage obeys the enabled saving policy and preserves native saving when disabled', async ({
  request,
}, info) => {
  await usingSavingPreferences(request, async (original) => {
    const reinstalled = await request.post('/api/sugar-test-host/reinstall-output-saving');
    await expect(reinstalled).toBeOK();
    expect(
      await reinstalled.json(),
      'native-saving-policy-hook: repeated installation retains exactly one native preparation handler',
    ).toEqual({ before: 1, after: 1, sameHandler: true });
    if (!isRecord(original.organization)) throw new Error('No native output organization setting.');
    const organization = {
      ...original.organization,
      path_pattern: 'Qualification/managed-witness-{source}',
    };
    for (const enabled of [false, true]) {
      await expect(
        await request.post(settings, {
          data: { ...original, organization, manage_workflow: enabled },
        }),
      ).toBeOK();
      const saved = await save(request, 'ordinary-policy-witness', enabled ? 0xde7132 : 0x319b65);
      const observed = {
        enabled,
        class: saved.node?.class_type,
        type: saved.image.type,
        rgba: saved.rgba,
      };
      await observe(info, observed);
      expect
        .soft(
          saved.node?.class_type,
          'native-saving-policy-hook: native history records the authorized saver for this submission',
        )
        .toBe(enabled ? 'SugarCubes.ManagedImageOutput' : 'SaveImage');
      expect
        .soft(
          saved.image.type,
          'native-saving-policy-hook: the saver publishes persistent history output',
        )
        .toBe('output');
      expect
        .soft(saved.rgba, 'native-saving-policy-hook: the stored image retains the submitted pixel')
        .toEqual(enabled ? [222, 113, 50, 255] : [49, 155, 101, 255]);
      if (enabled)
        expect
          .soft(
            saved.image.filename,
            'native-saving-policy-hook: the managed file uses the configured output name',
          )
          .toBe('managed-witness-saveimage.png');
      if (!enabled)
        expect
          .soft(
            saved.image.filename,
            'native-saving-policy-hook: disabled management preserves the native prefix',
          )
          .toMatch(/^NativePolicyWitness_/);
    }
  });
});

test('managed native PNGs obey the installed image metadata privacy flag on consecutive submissions', async ({
  request,
}, info) => {
  await usingSavingPreferences(request, async (original) => {
    await expect(
      await request.post(settings, { data: { ...original, manage_workflow: true } }),
    ).toBeOK();
    const first = await request.post(privacy, { data: false });
    await expect(first).toBeOK();
    const flag: unknown = await first.json();
    if (!isRecord(flag) || typeof flag.previous !== 'boolean')
      throw new Error('Missing original native metadata flag.');
    try {
      for (const disabled of [false, true]) {
        await expect(await request.post(privacy, { data: disabled })).toBeOK();
        const saved = await save(request, 'png-metadata-witness', disabled ? 0x18352f : 0x306890);
        await observe(info, {
          disabled,
          keys: Object.keys(saved.text).sort(),
          prompt: saved.text.prompt,
          workflow: saved.text.workflow,
        });
        expect(
          saved.node?.class_type,
          'P21: the actual image went through the SugarCubes managed saver',
        ).toBe('SugarCubes.ManagedImageOutput');
        for (const [key, value] of Object.entries({
          prompt: saved.prompt,
          workflow: saved.workflow,
        })) {
          if (disabled)
            expect
              .soft(saved.text[key], 'P21: disabled metadata omits the native ' + key + ' chunk')
              .toBeUndefined();
          else
            expect
              .soft(
                typeof saved.text[key] === 'string' ? JSON.parse(saved.text[key]) : null,
                'P21: enabled metadata embeds the exact submitted ' + key,
              )
              .toEqual(value);
        }
      }
    } finally {
      await expect(await request.post(privacy, { data: flag.previous })).toBeOK();
    }
  });
});

test('a managed original survives native mask failure and success with both staging files removed', async ({
  loaded: page,
  request,
}, info) => {
  await usingSavingPreferences(request, async (original) => {
    await expect(
      await request.post(settings, { data: { ...original, manage_workflow: true } }),
    ).toBeOK();
    const saved = await save(request, 'managed-mask-roundtrip', 0x3a71a9);
    const params = {
      filename: String(saved.image.filename),
      type: String(saved.image.type),
      subfolder: String(saved.image.subfolder),
    };
    const bytes = async () => {
      const file = await request.get('/api/view', { params });
      await expect(file).toBeOK();
      return createHash('sha256')
        .update(await file.body())
        .digest('hex');
    };
    const prior = await bytes();
    const capture = await request.post('/api/sugar-test-host/mask-staging');
    await expect(capture).toBeOK();
    const { token } = (await capture.json()) as { token: string };
    const observation = '/api/sugar-test-host/mask-staging/' + token;
    interface MaskEvent {
      event: string;
      name: string;
      original?: string;
      copy?: string;
      exists?: boolean;
    }
    const read = async () => {
      const response = await request.get(observation);
      await expect(response).toBeOK();
      return (await response.json()) as { events: MaskEvent[]; remaining: string[] };
    };
    try {
      const initial = await read();
      const outcomes = [];
      const pixels = new Uint8Array(24 * 16 * 4);
      for (let i = 0; i < pixels.length; i += 4) pixels[i + 3] = 128;
      const alpha = Array.from(new Uint8Array(UPNG.encode([pixels.buffer], 24, 16, 0)));
      const route = '/api/upload/mask';
      for (const ok of [false, true]) {
        const priorEvents = (await read()).events.length;
        const result = await page.evaluate(
          async ({ route, ok, params, alpha }) => {
            const fields = new FormData();
            fields.append('original_ref', JSON.stringify(params));
            fields.append('type', 'input');
            fields.append('overwrite', 'true');
            if (ok)
              fields.append(
                'image',
                new Blob([Uint8Array.from(alpha)], { type: 'image/png' }),
                'compat-mask-from-managed.png',
              );
            const res = await fetch(route, { method: 'POST', body: fields });
            const body = await res.text();
            return { status: res.status, body };
          },
          { route, ok, params, alpha },
        );
        const after = await read(),
          events = after.events.slice(priorEvents),
          staged = events.find((e) => e.event === 'staged'),
          removed = events.find((e) => e.event === 'removed');
        outcomes.push({
          route,
          status: result.status,
          nativeBody: result.body.slice(0, 180),
          events,
          remaining: after.remaining,
          originalPreserved: (await bytes()) === prior,
          stagedOriginal: !!staged && staged.original === prior && staged.copy === prior,
          pair: !!staged && staged.name === removed?.name && removed?.exists === false,
          clean: JSON.stringify(after.remaining) === JSON.stringify(initial.remaining),
        });
      }
      const actual = {
        managed: params.subfolder.startsWith('__sugarcubes_managed__/'),
        outcomes: outcomes.map((o) => ({
          status: o.status,
          stagedOriginal: o.stagedOriginal,
          pair: o.pair,
          clean: o.clean,
          originalPreserved: o.originalPreserved,
        })),
        distinct:
          !!outcomes[0]?.events[0] && outcomes[0].events[0].name !== outcomes[1]?.events[0]?.name,
      };
      await observeInstalledBehavior(info, { original: params, sha256: prior, outcomes }, actual);
      expect(
        actual,
        'mask-cleanup: the native handler receives the staged original for both requests; its rejection and success each leave the registered original intact and remove precisely their own temporary file',
      ).toEqual({
        managed: true,
        outcomes: [400, 200].map((status) => ({
          status,
          stagedOriginal: true,
          pair: true,
          clean: true,
          originalPreserved: true,
        })),
        distinct: true,
      });
    } finally {
      await expect(await request.delete(observation)).toBeOK();
    }
  });
});

test(
  'releasing managed prefix editing lets the native saver write and reopen the exact authored path',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    await usingSavingPreferences(request, async (original) => {
      await expect(
        await request.post(settings, { data: { ...original, manage_workflow: false } }),
      ).toBeOK();
      await waitForWorkflowRestore(page);
      await setting(page, 'Comfy.VueNodes.Enabled', true);
      const id = await page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const h = app as unknown as SavingHost;
        await h.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
        const add = (type: string) => {
          const n = window.LiteGraph!.createNode(type) as unknown as SavingNode;
          h.graph.add(n);
          return n;
        };
        const source = add('EmptyImage'),
          target = add('SaveImage');
        source.pos = [120, 230];
        target.pos = [500, 230];
        source.connect(0, target, 0);
        for (const w of source.widgets) if (w.name === 'width' || w.name === 'height') w.value = 16;
        target.widgets.find((w) => w.name === 'filename_prefix')!.value = 'BeforePrefix';
        h.canvas.centerOnNode(target);
        return target.id;
      });
      const input = page
        .locator('.lg-node[data-node-id="' + id + '"]')
        .locator('input:not([type=checkbox]),textarea')
        .first();
      await expect(input).toBeVisible();
      const ownership = await page.evaluate(async (id) => {
        const { app } = await import('/scripts/app.js');
        const h = app as unknown as SavingHost;
        const node = h.graph._nodes.find((n) => n.id === id)!;
        const url = '/extensions/SugarCubes/comfyui/ui/output_saving/NativeSavePrefixFields.js';
        const {
          NativeSavePrefixFields,
        }: typeof import('../../../frontend/comfyui/ui/output_saving/NativeSavePrefixFields.js') =
          await import(url);
        const adapter = new NativeSavePrefixFields(document);
        const field = document.querySelector<HTMLInputElement>(
          '.lg-node[data-node-id="' + id + '"] input,.lg-node[data-node-id="' + id + '"] textarea',
        )!;
        const w = node.widgets.find((w) => w.name === 'filename_prefix')!;
        adapter.reconcile(
          [
            {
              node: node as unknown as Record<string, unknown>,
              path: String(id),
              label: 'Native SaveImage',
            },
          ],
          true,
        );
        const managed = { readOnly: field.readOnly, disabled: w.disabled === true };
        adapter.dispose();
        return { managed, released: !field.readOnly && w.disabled !== true };
      }, id);
      const prefix = 'Qualification/NativePrefixChoice';
      await input.fill(prefix);
      await input.press('Tab');
      const submitted = await page.evaluate(async (id) => {
        const { app } = await import('/scripts/app.js');
        const h = app as unknown as SavingHost;
        const workflow = JSON.parse(JSON.stringify(h.graph.serialize()));
        await h.loadGraphData(workflow);
        const n = h.graph._nodes.find((n) => String(n.id) === String(id))!;
        h.canvas.centerOnNode(n);
        const { output } = await h.graphToPrompt();
        return {
          output,
          workflow,
          value: n.widgets.find((w) => w.name === 'filename_prefix')?.value,
        };
      }, id);
      const reopened = await input.inputValue();
      const submittedPrefix = submitted.output[String(id)]?.inputs.filename_prefix;
      const queued = await request.post('/api/prompt', {
        data: {
          prompt: submitted.output,
          extra_data: { extra_pnginfo: { workflow: submitted.workflow } },
        },
      });
      await expect(queued).toBeOK();
      const promptId = (await queued.json()).prompt_id;
      const read = async () => {
        const r = await request.get('/api/history/' + promptId);
        await expect(r).toBeOK();
        return (await r.json())[promptId]?.outputs?.[String(id)]?.images?.[0] as
          | { filename: string; type: string; subfolder: string }
          | undefined;
      };
      await expect.poll(read).toBeDefined();
      const image = (await read())!;
      const file = await request.get('/api/view', { params: image });
      await expect(file).toBeOK();
      const actual = {
        ...ownership,
        reopened,
        graphValue: submitted.value,
        submittedPrefix,
        subfolder: image.subfolder,
        nativeFilename: /^NativePrefixChoice_\d+_?\.png$/.test(image.filename),
        png: (await file.body()).subarray(1, 4).toString() === 'PNG',
      };
      await observeInstalledBehavior(info, { id, image, ...actual }, actual);
      expect(
        actual,
        'S149: managed SaveImage protects the native text field; releasing it preserves an editable prefix through workflow reopen and actual on-disk PNG naming',
      ).toEqual({
        managed: { readOnly: true, disabled: true },
        released: true,
        reopened: prefix,
        graphValue: prefix,
        submittedPrefix: prefix,
        subfolder: 'Qualification',
        nativeFilename: true,
        png: true,
      });
    });
  },
);
interface SavingNode {
  id: number;
  type: string;
  pos: [number, number];
  widgets: { name: string; value: unknown; disabled?: boolean }[];
  connect(slot: number, target: SavingNode, input: number): void;
}
interface SavingHost {
  graph: { _nodes: SavingNode[]; add(n: SavingNode): void; serialize(): unknown };
  canvas: { centerOnNode(n: SavingNode): void };
  loadGraphData(data: unknown): Promise<void>;
  graphToPrompt(): Promise<{
    output: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  }>;
}

test(
  'dropping one native result restores the files of both saving nodes to their own output sources',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    await usingSavingPreferences(request, async (original) => {
      await expect(
        await request.post(settings, { data: { ...original, manage_workflow: true } }),
      ).toBeOK();
      await waitForWorkflowRestore(page);
      const setup = await page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const h = app as unknown as SavingHost;
        await h.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
        const add = (type: string) => {
          const n = window.LiteGraph!.createNode(type) as unknown as SavingNode;
          h.graph.add(n);
          return n;
        };
        const ids = [];
        for (const [i, color] of [0xde2630, 0x1848ad].entries()) {
          const source = add('EmptyImage'),
            save = add('SaveImage');
          source.pos = [85, 120 + 280 * i];
          save.pos = [465, 120 + 280 * i];
          source.connect(0, save, 0);
          for (const w of source.widgets) {
            if (w.name === 'width' || w.name === 'height') w.value = 16;
            else if (w.name === 'color') w.value = color;
          }
          save.widgets.find((w) => w.name === 'filename_prefix')!.value = 'NativeDrop' + i;
          Reflect.set(save, 'title', 'Drop output ' + i);
          ids.push(String(save.id));
        }
        const { output } = await h.graphToPrompt();
        return { ids, output, workflow: JSON.parse(JSON.stringify(h.graph.serialize())) };
      });
      const receipt = await request.post('/api/prompt', {
        data: { prompt: setup.output, extra_data: { extra_pnginfo: { workflow: setup.workflow } } },
      });
      await expect(receipt).toBeOK();
      const id = (await receipt.json()).prompt_id;
      interface Ref {
        filename: string;
        subfolder: string;
        type: string;
      }
      const outputs = async () => {
        const r = await request.get('/api/history/' + id);
        await expect(r).toBeOK();
        return (await r.json())[id]?.outputs as Record<string, { images: Ref[] }> | undefined;
      };
      await expect.poll(outputs).toBeDefined();
      const history = (await outputs())!,
        refs = setup.ids.map((id) => history[id]!.images[0]!);
      const dropped = await request.get('/api/view', { params: { ...refs[1]! } });
      await expect(dropped).toBeOK();
      const data = await dropped.body();
      const png = UPNG.decode(Uint8Array.from(data).buffer);
      const meta = png.tabs.tEXt?.sugarcubes_output;
      if (!meta) throw new Error('Native managed PNG has no sugarcubes_output run metadata');
      const run = JSON.parse(meta).run_id as string;
      const result = await page.evaluate(
        async ({ data, filename, run }) => {
          const { app } = await import('/scripts/app.js');
          const h = app as unknown as SavingHost;
          await h.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
          const base = '/extensions/SugarCubes/comfyui/ui/execution/infrastructure/';
          const {
            ComfyWorkflowExecutionRuntime,
          }: typeof import('../../../frontend/comfyui/ui/execution/infrastructure/ComfyWorkflowExecutionRuntime.js') =
            await import(base + 'ComfyWorkflowExecutionRuntime.js');
          const proto = ComfyWorkflowExecutionRuntime.prototype,
            restore = proto.restoreRunImages;
          const calls: {
            sameRun: boolean;
            restored: number;
            images: { source: string; index: number; image: Record<string, unknown> }[];
          }[] = [];
          proto.restoreRunImages = function (runId, images) {
            const restored = restore.call(this, runId, images);
            calls.push({
              sameRun: runId === run,
              restored,
              images: images.map((x) => ({
                source: x.sourceNodeId,
                index: x.imageIndex,
                image: x.image,
              })),
            });
            return restored;
          };
          try {
            const transfer = new DataTransfer();
            transfer.items.add(new File([Uint8Array.from(data)], filename, { type: 'image/png' }));
            const canvas =
              document.querySelector('canvas#graph-canvas') ??
              document.querySelector('canvas.lgraphcanvas') ??
              document.querySelector('canvas');
            if (!canvas) throw Error('Native graph canvas missing');
            canvas.dispatchEvent(
              new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }),
            );
            for (let attempt = 0; attempt < 180 && !calls.length; attempt++)
              await new Promise((r) => setTimeout(r, 25));
            return { calls, loaded: h.graph._nodes.map((n) => String(n.id)) };
          } finally {
            proto.restoreRunImages = restore;
          }
        },
        { data: Array.from(data), filename: refs[1]!.filename, run },
      );
      const rows = result.calls[0]?.images ?? [];
      const stable: { source: string; index: number; filename: unknown; rgb: number[] }[] = [];
      for (const row of rows) {
        const image = row.image;
        const f = await request.get('/api/view', {
          params: {
            filename: String(image.filename),
            subfolder: String(image.subfolder),
            type: String(image.type),
          },
        });
        let rgb: number[] = [];
        if (f.ok()) {
          const p = UPNG.decode(Uint8Array.from(await f.body()).buffer);
          rgb = [...new Uint8Array(UPNG.toRGBA8(p)[0]!).slice(0, 3)];
        }
        stable.push({ source: row.source, index: row.index, filename: image.filename, rgb });
      }
      const intended = setup.ids.map((source, i) => ({
        source,
        index: 1,
        filename: refs[i]!.filename,
        rgb: i === 0 ? [222, 38, 48] : [24, 72, 173],
      }));
      const actual = {
        calls: result.calls.length,
        sameRun: result.calls[0]?.sameRun ?? false,
        restored: result.calls[0]?.restored ?? 0,
        workflowLoaded: setup.ids.every((id) => result.loaded.includes(id)),
        sources:
          stable.length === 2 &&
          intended.every((e) => stable.some((o) => JSON.stringify(o) === JSON.stringify(e))),
      };
      await observeInstalledBehavior(info, { run, refs, result, stable, intended }, actual);
      expect(
        actual,
        'dropped-run-images: a real drop opens the saved workflow and independently restores both real PNGs, including the file not dropped, to their original node and index',
      ).toEqual({ calls: 1, sameRun: true, restored: 2, workflowLoaded: true, sources: true });
    });
  },
);
