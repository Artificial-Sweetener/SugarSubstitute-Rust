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
/** Capture attributable browser failures alongside the full console transcript. */
import type { ConsoleMessage, Page, TestInfo } from '@playwright/test';
import type { BrowserFailure } from './BrowserErrorGate.js';

/**
 * Name the failure an error's logged object describes. The host logs failures of its own, such as
 * a code chunk it could not load, as plain objects that carry the message and the URL involved.
 */
async function consoleFailure(event: ConsoleMessage): Promise<BrowserFailure> {
  const failure: BrowserFailure = { kind: 'console', message: event.text(), ...event.location() };
  const [headline, detail] = event.args();
  if (!headline || !detail) return failure;
  try {
    const [label, reason] = await Promise.all([
      headline.jsonValue(),
      detail.evaluate((value: unknown) => {
        if (!value || typeof value !== 'object') return undefined;
        const error = 'error' in value ? value.error : value;
        if (error instanceof Error) return { message: error.message, stack: error.stack };
        if ('reason' in value && typeof value.reason === 'string') return { message: value.reason };
        if ('message' in value && typeof value.message === 'string')
          return {
            message:
              'url' in value && typeof value.url === 'string' && !value.message.includes(value.url)
                ? value.message + ' (' + value.url + ')'
                : value.message,
          };
        return undefined;
      }),
    ]);
    if (typeof label === 'string' && reason) {
      failure.message = label.includes(reason.message) ? label : label + ': ' + reason.message;
      if (reason.stack !== undefined) failure.stack = reason.stack;
    }
  } catch {
    // A navigation can destroy a console argument's execution context before it is read.
  }
  return failure;
}

/** What a scenario's page reported, split at the last page load the scenario abandoned. */
export interface BrowserDiagnostics {
  /**
   * Set aside what the page reported so far. A load abandoned because the machine ran out of
   * socket buffers raises errors of its own, such as a startup module it could not fetch; those
   * belong to the shortage and the discarded document, not to the load the scenario runs on.
   */
  abandonLoad(): void;
  /** Attach the transcript and every failure; yields the failures of the load that counts. */
  attach(info: TestInfo): Promise<BrowserFailure[]>;
}

/** Record the page's failures and transcript from now on. */
export function captureBrowserDiagnostics(page: Page): BrowserDiagnostics {
  const messages: Promise<string>[] = [];
  let failures: Promise<BrowserFailure>[] = [];
  const abandoned: Promise<BrowserFailure>[] = [];
  page.on('pageerror', (error) => {
    messages.push(Promise.resolve(error.stack ?? error.message));
    failures.push(
      Promise.resolve({
        kind: 'exception',
        message: error.message,
        ...(error.stack !== undefined ? { stack: error.stack } : {}),
      }),
    );
  });
  page.on('response', (response) => {
    if (
      response.status() >= 400 &&
      new URL(response.url()).pathname.startsWith('/extensions/SugarCubes/')
    ) {
      failures.push(
        Promise.resolve({
          kind: 'resource',
          message: 'HTTP ' + response.status(),
          url: response.url(),
        }),
      );
    }
  });
  page.on('console', (event) => {
    if (event.type() === 'error') {
      const failure = consoleFailure(event);
      failures.push(failure);
      messages.push(failure.then((described) => described.message));
    } else if (event.type() === 'warning') messages.push(Promise.resolve(event.text()));
  });
  return {
    abandonLoad() {
      abandoned.push(...failures);
      failures = [];
    },
    async attach(info) {
      const observed = await Promise.all(failures);
      await info.attach('browser-errors', {
        body: JSON.stringify(observed),
        contentType: 'application/json',
      });
      if (abandoned.length)
        await info.attach('abandoned-load-browser-errors', {
          body: JSON.stringify(await Promise.all(abandoned)),
          contentType: 'application/json',
        });
      await info.attach('browser-diagnostics', {
        body: (await Promise.all(messages)).join('\n'),
        contentType: 'text/plain',
      });
      return observed;
    },
  };
}
