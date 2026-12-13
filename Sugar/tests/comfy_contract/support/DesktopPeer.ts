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

/** Reload the real page with the desktop session transport active from startup. */
import type { Page } from '@playwright/test';
import type {
  SessionCheckpoint,
  SessionMessage,
  SessionOperation,
} from '../../../integrations/contracts/SessionProtocol.generated.js';
import { setting, waitForWorkflowRestore } from './NativeWorkflow.js';

interface ReadyObservation {
  message: SessionMessage;
  spinner: boolean | null;
  active: string | null;
  title: string | null;
}
interface Peer {
  observations: ReadyObservation[];
  requestCapture(): string;
  restore(checkpoint: SessionCheckpoint): Promise<string>;
}
declare global {
  interface Window {
    compatibilitySessionPeer: Peer;
    compatibilityCaptures: string[];
  }
}

export async function connectDesktop(page: Page, persist: boolean) {
  await setting(page, 'Comfy.Workflow.Persist', persist);
  await page.addInitScript(() => {
    const scope = {
      installation: '1'.repeat(32),
      profile: 'compatibility',
      workspace: '98a4a63e-8aee-4167-b5cb-c9bd1dcaf017',
      backend: '045f84ad-74fb-4214-a52c-a2f122b0ee84',
    };
    const observations: ReadyObservation[] = [];
    let receive: ((m: SessionMessage) => void) | null = null;
    let revision = 0;
    const peer: Peer = {
      observations,
      async restore(checkpoint) {
        const text = JSON.stringify(checkpoint);
        const bytes = new TextEncoder().encode(text);
        const hash = await crypto.subtle.digest('SHA-256', bytes);
        const digest = Array.from(new Uint8Array(hash), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join('');
        const ready = observations
          .map((row) => row.message)
          .reverse()
          .find((m) => m.operation.kind === 'ready');
        if (!receive || ready?.operation.kind !== 'ready')
          throw new Error('Missing native ready fence during restore');
        const requestId = crypto.randomUUID();
        const transferId = crypto.randomUUID();
        const operations: SessionOperation[] = [
          {
            kind: 'begin',
            transfer: {
              id: transferId,
              checkpointId: checkpoint.id,
              revision: checkpoint.revision,
              bytes: bytes.length,
              chunks: 1,
              digest,
              direction: 'materialize',
            },
          },
          { kind: 'chunk', transferId, index: 0, text },
          { kind: 'commit', transferId },
          { kind: 'materialize', transferId, fence: ready.operation.fence },
        ];
        for (const operation of operations) receive({ ...ready, requestId, operation });
        return requestId;
      },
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
          if (
            message.operation.kind === 'acknowledged' &&
            (message.operation.phase === 'captured' || message.operation.phase === 'materialized')
          ) {
            const acknowledgement: SessionMessage = {
              ...message,
              operation: {
                ...message.operation,
                phase: message.operation.phase === 'captured' ? 'durable' : 'restored',
              },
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
  await waitForWorkflowRestore(page, 30_000);
}
