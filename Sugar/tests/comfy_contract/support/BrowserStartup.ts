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

/**
 * The machine running the browser briefly had no socket buffers for a request. It says nothing
 * about the host, and a page that lost a startup script to it never finishes loading.
 */
export const SOCKETS_EXHAUSTED = 'net::ERR_NO_BUFFER_SPACE';

/** The same shortage as the browser reports it when its own request budget is what ran out. */
const LOCAL_SHORTAGES = [SOCKETS_EXHAUSTED, 'net::ERR_INSUFFICIENT_RESOURCES'];

/** How many times one scenario loads the host page when the machine ran out of socket buffers. */
export const PAGE_LOAD_ATTEMPTS = 3;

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
  let reportExhaustion = (): void => undefined;
  const socketsExhausted = new Promise<void>((resolve) => {
    reportExhaustion = resolve;
  });
  let reportServerError = (_problem: string): void => undefined;
  const serverError = new Promise<string>((resolve) => {
    reportServerError = resolve;
  });
  const failed = (request: Request) => {
    const path = pending.get(request);
    const problem = request.failure()?.errorText ?? 'Request failed';
    if (path) errors.push({ path, problem });
    if (path && LOCAL_SHORTAGES.some((shortage) => problem.includes(shortage))) reportExhaustion();
    pending.delete(request);
  };
  const response = (reply: Response) => {
    const path = pending.get(reply.request());
    if (path && reply.status() >= 400) errors.push({ path, problem: 'HTTP ' + reply.status() });
    if (path && reply.status() >= 500) reportServerError(path + ' answered HTTP ' + reply.status());
  };
  page
    .on('request', started)
    .on('requestfinished', finished)
    .on('requestfailed', failed)
    .on('response', response);
  return {
    /** Settles when a request to the host failed for lack of local socket buffers. */
    socketsExhausted,
    /** Settles with the first host request the page made that the host answered with a server error. */
    serverError,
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

/** Wait for Comfy to end the installed extension's setup, whichever way it ended. */
export async function waitForSugarSetup(page: Page): Promise<'loaded' | 'failed'> {
  const signal = await page.waitForFunction(
    () => {
      const outcome = document.documentElement.getAttribute('data-sugarcubes-setup');
      return (outcome === 'loaded' || outcome === 'failed') && outcome;
    },
    undefined,
    { timeout: OPERATION_HANG_GUARD_MS },
  );
  const outcome = (await signal.jsonValue()) as 'loaded' | 'failed';
  await signal.dispose();
  return outcome;
}

/** Wait for Comfy to finish the installed extension's actual setup under the shared browser guard. */
export async function expectSugarLoaded(page: Page): Promise<void> {
  if ((await waitForSugarSetup(page)) === 'failed') throw new Error(failedSetupMessage);
}
