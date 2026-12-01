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
/** Capture acquisition of the installed extension up to SugarCubes.UI's terminal setup signal. */
import type { Page, Request, Response } from '@playwright/test';

import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';

const failedSetupMessage = 'SugarCubes.UI reported failed in data-sugarcubes-setup';

/** Only retain local URL paths, HTTP status and transport failures for the isolated host. */
export function watchBrowserStartup(page: Page, baseURL: string) {
  const origin = new URL(baseURL).origin;
  const pending = new Map<Request, string>();
  const errors: { path: string; problem: string }[] = [];
  const finishedScripts = new Set<string>();
  const started = (request: Request) => {
    const address = new URL(request.url());
    if (address.origin === origin) pending.set(request, address.pathname);
  };
  const finished = (request: Request) => {
    const path = pending.get(request);
    if (path?.startsWith('/extensions/SugarCubes/') && request.resourceType() === 'script')
      finishedScripts.add(path);
    pending.delete(request);
  };
  const failed = (request: Request) => {
    const path = pending.get(request);
    if (path) errors.push({ path, problem: request.failure()?.errorText ?? 'Request failed' });
    pending.delete(request);
  };
  const response = (reply: Response) => {
    const path = pending.get(reply.request());
    if (path && reply.status() >= 400) errors.push({ path, problem: 'HTTP ' + reply.status() });
  };
  page
    .on('request', started)
    .on('requestfinished', finished)
    .on('requestfailed', failed)
    .on('response', response);
  return {
    state(error: unknown) {
      return {
        outcome:
          error instanceof Error && error.message.includes(failedSetupMessage)
            ? 'failed'
            : 'unconfirmed',
        completedPackScripts: [...finishedScripts].sort(),
        pendingPaths: [...new Set(pending.values())].sort(),
        errors,
      };
    },
    stop() {
      page
        .off('request', started)
        .off('requestfinished', finished)
        .off('requestfailed', failed)
        .off('response', response);
    },
  };
}

/** Wait for Comfy to finish the installed extension's actual setup under the shared browser guard. */
export async function expectSugarLoaded(page: Page): Promise<void> {
  const signal = await page.waitForFunction(
    () => {
      const outcome = document.documentElement.getAttribute('data-sugarcubes-setup');
      return (outcome === 'loaded' || outcome === 'failed') && outcome;
    },
    undefined,
    { timeout: OPERATION_HANG_GUARD_MS },
  );
  const outcome = await signal.jsonValue();
  await signal.dispose();
  if (outcome === 'failed') throw new Error(failedSetupMessage);
}
