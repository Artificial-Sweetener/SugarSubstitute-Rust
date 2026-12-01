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

/** Observe SugarCubes desktop messages at the embedded-page boundary on a real Comfy installation. */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import type {
  SessionMessage,
  SessionOperation,
} from '../../../integrations/contracts/SessionProtocol.generated.js';
import { expect, test } from '../support/LiveComfy.js';
import { loadWorkflow, setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';

interface ReadyObservation {
  message: SessionMessage;
  spinner: boolean | null;
  active: string | null;
  title: string | null;
}
interface Peer {
  observations: ReadyObservation[];
  requestCapture(): string;
}
declare global {
  interface Window {
    compatibilitySessionPeer: Peer;
  }
}

async function connect(page: Page, persist: boolean) {
  await setting(page, 'Comfy.Workflow.Persist', persist);
  await page.addInitScript(() => {
    const scope = {
      installation: '1'.repeat(32),
      profile: 'compatibility',
      workspace: crypto.randomUUID(),
      backend: crypto.randomUUID(),
    };
    const observations: ReadyObservation[] = [];
    let receive: ((m: SessionMessage) => void) | null = null;
    let revision = 0;
    const peer: Peer = {
      observations,
      requestCapture() {
        const ready = observations
          .map((r) => r.message)
          .reverse()
          .find((m) => m.operation.kind === 'ready');
        if (!receive || !ready || ready.operation.kind !== 'ready')
          throw new Error('The installed workspace has not announced readiness.');
        const requestId = crypto.randomUUID();
        receive({
          ...ready,
          requestId,
          operation: {
            kind: 'capture',
            fence: ready.operation.fence,
            checkpointId: crypto.randomUUID(),
            revision: ++revision,
          },
        });
        return requestId;
      },
    };
    Object.assign(window, {
      compatibilitySessionPeer: peer,
      sugarcubesSessionHost: {
        origin: location.origin,
        scope,
        webview: crypto.randomUUID(),
        send(message: SessionMessage) {
          const host = Reflect.get(window, 'app') as
            | {
                graph?: { getNodeById(id: number): { title?: string } | null };
                extensionManager?: {
                  spinner?: boolean;
                  workflow?: { activeWorkflow?: { filename?: string } };
                };
              }
            | undefined;
          if (message.operation.kind === 'acknowledged' && message.operation.phase === 'captured') {
            const acknowledgement: SessionMessage = {
              ...message,
              operation: { ...message.operation, phase: 'durable' },
            };
            queueMicrotask(() => receive?.(acknowledgement));
          }
          observations.push({
            message,
            spinner: host?.extensionManager?.spinner ?? null,
            active: host?.extensionManager?.workflow?.activeWorkflow?.filename ?? null,
            title: host?.graph?.getNodeById(1)?.title ?? null,
          });
        },
        subscribe(callback: (m: SessionMessage) => void) {
          receive = callback;
          return () => {
            receive = null;
          };
        },
      },
    });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForWorkflowRestore(page);
}
async function observations(page: Page) {
  return page.evaluate(() => window.compatibilitySessionPeer.observations);
}
async function ready(page: Page) {
  return (await observations(page)).filter((row) => row.message.operation.kind === 'ready');
}
async function capture(page: Page) {
  await expect
    .poll(async () => (await ready(page)).at(-1)?.message.operation)
    .toMatchObject({ kind: 'ready', committed: true, workflowPersistence: true });
  const id = await page.evaluate(() =>
    window.compatibilitySessionPeer.requestCapture(),
  );
  const messages = async () =>
    (await observations(page))
      .map((row) => row.message)
      .filter((m) => m.requestId === id)
      .map((m) => m.operation);
  await expect
    .poll(
      async () => (await messages()).find((op) => op.kind === 'error' || op.kind === 'commit'),
      { message: 'The desktop capture must finish with a committed checkpoint transfer' },
    )
    .toMatchObject({ kind: 'commit' });
  const chunks = (await messages())
    .filter((m): m is Extract<SessionOperation, { kind: 'chunk' }> => m.kind === 'chunk')
    .sort((a, b) => a.index - b.index);
  return JSON.parse(chunks.map((m) => m.text).join('')) as {
    frontend: string;
    sugarcubes: string;
    entries: unknown[];
  };
}

test('committed desktop readiness honors the native workflow persistence preference from startup', async ({
  loaded: page,
}, info) => {
  await connect(page, false);
  await expect
    .poll(async () => (await ready(page)).at(-1)?.message.operation, {
      message:
        'P15: committed startup reports the installed disabled workflow persistence preference',
    })
    .toMatchObject({ kind: 'ready', committed: true, workflowPersistence: false });
  const states = await ready(page);
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(
      states.map((s) => ({
        op:
          s.message.operation.kind === 'ready'
            ? {
                committed: s.message.operation.committed,
                persistence: s.message.operation.workflowPersistence,
              }
            : null,
        spinner: s.spinner,
        active: s.active,
      })),
    ),
  });
  expect(
    states.some(
      (s) =>
        s.message.operation.kind === 'ready' &&
        s.message.operation.committed &&
        s.message.operation.workflowPersistence,
    ),
    'P15: a disabled session never announces a committed opt-in',
  ).toBe(false);
  await setting(page, 'Comfy.Workflow.Persist', true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForWorkflowRestore(page);
  await expect
    .poll(async () => (await ready(page)).at(-1)?.message.operation, {
      message: 'P15: the next committed startup reports the new native persistence preference',
    })
    .toMatchObject({ committed: true, workflowPersistence: true });
});

test('the desktop checkpoint carries the actual installed frontend version and its unavailable fallback', async ({
  loaded: page,
}, info) => {
  const directory = process.env.SUGAR_COMPAT_OUTPUT;
  if (!directory) throw new Error('Expected the host runner evidence directory.');
  const host = JSON.parse(await readFile(path.join(directory, 'versions.json'), 'utf8')) as {
    frontend: string;
  };
  await connect(page, true);
  await loadWorkflow(page);
  const current = await capture(page);
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ installed: host.frontend, reported: current.frontend }),
  });
  expect(
    current.frontend,
    'S182: the captured frontend version matches the installed frontend package',
  ).toBe(host.frontend);
  const old = await page.evaluateHandle(() =>
    Object.getOwnPropertyDescriptor(window, '__COMFYUI_FRONTEND_VERSION__'),
  );
  try {
    await page.evaluate(() => {
      Reflect.deleteProperty(window, '__COMFYUI_FRONTEND_VERSION__');
    });
    const fallback = await capture(page);
    expect(
      fallback.frontend,
      'S182: missing native frontend version is explicitly reported as Unavailable',
    ).toBe('Unavailable');
    expect(
      fallback.sugarcubes,
      'S182: the SugarCubes version survives loss of the frontend version',
    ).toBe(current.sugarcubes);
  } finally {
    await old.evaluate((descriptor) => {
      if (descriptor) Object.defineProperty(window, '__COMFYUI_FRONTEND_VERSION__', descriptor);
    });
    await old.dispose();
  }
});

async function namedDesktopWorkflow(page: Page) {
  await setting(page, 'Comfy.Workflow.Persist', true);
  await loadWorkflow(page);
  await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as {
      graph: { serialize(): unknown };
      loadGraphData(data: unknown, clean: boolean, restore: boolean, name: string): Promise<void>;
    };
    await host.loadGraphData(host.graph.serialize(), true, true, 'Desktop Amber');
  });
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          Object.keys(localStorage).some(
            (k) => k.includes('DraftIndex') && localStorage.getItem(k)?.includes('Desktop Amber'),
          ),
        ),
      {
        message:
          'The real native draft writer must save the named workflow before the next desktop startup',
      },
    )
    .toBe(true);
}

test('desktop readiness waits for Comfy to finish loading the named native document before committing', async ({
  loaded: page,
}, info) => {
  await namedDesktopWorkflow(page);
  await connect(page, true);
  await expect
    .poll(async () => (await ready(page)).at(-1)?.message.operation)
    .toMatchObject({ committed: true });
  const states = (await ready(page)).map(({ message, spinner, active, title }) => ({
    committed: message.operation.kind === 'ready' && message.operation.committed,
    spinner,
    active,
    title,
  }));
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(states),
  });
  expect(
    states.some((s) => s.spinner === true && !s.committed),
    'S181: the real Comfy startup reports its loading window before commitment',
  ).toBe(true);
  const first = states.find((s) => s.committed);
  expect(
    first,
    'S181: the first committed desktop message sees the native spinner settled, the restored named tab and its actual graph',
  ).toMatchObject({ spinner: false, active: 'Desktop Amber', title: 'Compatibility swatch' });
  expect(
    states.filter((s) => s.spinner === true && s.committed),
    'S181: no desktop commit can precede native loading completion',
  ).toEqual([]);
});
