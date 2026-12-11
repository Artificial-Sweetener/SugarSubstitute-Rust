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
import type { Page } from '@playwright/test';
import type { ComfyQueueApi } from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';
import type { ComfyWorkflowEventAdapter } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyWorkflowEventAdapter.js';
import type { WorkflowProgressStore } from '../../../frontend/comfyui/ui/execution/application/WorkflowProgressStore.js';
import type { WorkflowExecutionIngestor } from '../../../frontend/comfyui/ui/execution/application/WorkflowExecutionIngestor.js';
import type { WorkflowRunRegistry } from '../../../frontend/comfyui/ui/execution/application/WorkflowRunRegistry.js';
import type { WorkflowResultStore } from '../../../frontend/comfyui/ui/execution/application/WorkflowResultStore.js';
import type { WorkflowGenerationEvents } from '../../../frontend/comfyui/ui/execution/application/WorkflowGenerationEvents.js';

/** Observe real client events with the same execution owner used by the frame. */
export function observeInstalledQueueProgress(page: Page) {
  return page.evaluateHandle(async () => {
    const client = '/scripts/api.js';
    const { api }: { api: ComfyQueueApi } = await import(client);
    const base = '/extensions/SugarCubes/comfyui/ui/execution';
    const {
      ComfyWorkflowEventAdapter: Events,
    }: { ComfyWorkflowEventAdapter: typeof ComfyWorkflowEventAdapter } = await import(
      `${base}/infrastructure/ComfyWorkflowEventAdapter.js`
    );
    const {
      WorkflowProgressStore: Progress,
    }: { WorkflowProgressStore: typeof WorkflowProgressStore } = await import(
      `${base}/application/WorkflowProgressStore.js`
    );
    const {
      WorkflowExecutionIngestor: Ingestor,
    }: { WorkflowExecutionIngestor: typeof WorkflowExecutionIngestor } = await import(
      `${base}/application/WorkflowExecutionIngestor.js`
    );
    const { WorkflowRunRegistry: Runs }: { WorkflowRunRegistry: typeof WorkflowRunRegistry } =
      await import(`${base}/application/WorkflowRunRegistry.js`);
    const { WorkflowResultStore: Results }: { WorkflowResultStore: typeof WorkflowResultStore } =
      await import(`${base}/application/WorkflowResultStore.js`);
    const {
      WorkflowGenerationEvents: Generation,
    }: { WorkflowGenerationEvents: typeof WorkflowGenerationEvents } = await import(
      `${base}/application/WorkflowGenerationEvents.js`
    );
    const errors: string[] = [];
    const report = (error: unknown) => errors.push(String(error));
    const runs = new Runs();
    const results = new Results();
    const live = new Progress((id) => runs.read(id));
    const ingestor = new Ingestor({
      runs,
      results,
      generation: new Generation(report),
      clock: {
        now: () => performance.now(),
        later(delay, callback) {
          const timer = setTimeout(callback, delay);
          return () => clearTimeout(timer);
        },
      },
      logger: { warn: report },
      imageAccepted: () => undefined,
      recover: () => undefined,
    });
    const events = new Events({
      api,
      ingestor,
      progress: live,
      logger: { error: report },
      connection: () => undefined,
      queue: () => undefined,
      reconnect: () => undefined,
      preview: () => undefined,
    });
    events.install();
    return {
      live,
      errors,
      close() {
        events.dispose();
        live.dispose();
      },
    };
  });
}
